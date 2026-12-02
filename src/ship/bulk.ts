/**
 * Shared helpers for bulk indexing via /proxy/_bulk.
 *
 * UI Ship already uses data-stream-safe `create` actions and strips `__dataset`
 * (see runShipWorkload). Prefer those patterns on every Elastic 9.x cluster —
 * see `esBulkCompat.ts` for the Rubrik CLI contract and shared NDJSON builders.
 */

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Data-stream templates pin `data_stream.dataset` / `event.dataset` as constant_keyword, so a doc
 * whose body names a different dataset than the index it is routed to is rejected (and, on 9.x,
 * silently diverted to the failure store while the bulk item still reports 201). Make the body
 * agree with the routing target.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- ECS docs are dynamic per service
export function alignDatasetToIndex<T extends Record<string, any>>(doc: T, index: string): T {
  const m = /^(logs|metrics|traces)-(.+)-[^-]+$/.exec(index);
  const ds = doc.data_stream;
  if (!m || !ds || typeof ds !== "object") return doc;
  const type = m[1]!;
  const dataset = m[2]!;
  const ev = doc.event;
  const evMismatch =
    ev && typeof ev === "object" && ev.dataset !== undefined && ev.dataset !== dataset;
  if (ds.dataset === dataset && ds.type === type && !evMismatch) return doc;
  const out: Record<string, unknown> = doc;
  out.data_stream = { ...ds, type, dataset };
  if (evMismatch) out.event = { ...ev, dataset };
  return doc;
}

/**
 * APM docs share one generator output but live in different data streams: error and metric
 * events are `logs-apm.error-*` / `metrics-apm.*`, not `traces-apm-*`. Route by the doc's own
 * data_stream when it names a non-trace `apm.*` dataset.
 */
export function routeDocIndex(
  doc: { data_stream?: { type?: string; dataset?: string; namespace?: string } },
  index: string
): string {
  const ds = doc.data_stream;
  if (ds?.type && ds.type !== "traces" && ds.dataset?.startsWith("apm.")) {
    return `${ds.type}-${ds.dataset}-${ds.namespace || "default"}`;
  }
  return index;
}

/** Simulated response for dry-run mode. */
export function dryRunResponse(): Response {
  return new Response(JSON.stringify({ took: 0, errors: false, items: [] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * HTTP status codes that indicate a permanent client error where retrying the
 * identical request will never succeed.
 */
const NON_RETRYABLE_STATUS = new Set([400, 401, 403, 404, 405, 409, 413, 422, 429]);

/**
 * Fetch with exponential-backoff retry for transient network errors, 5xx responses,
 * and non-JSON proxy error pages (nginx 502/504 returning HTML).
 * Permanent 4xx errors (400, 401, 403, 404, 413, etc.) are never retried.
 */
export async function fetchWithRetry(
  url: string,
  options: RequestInit,
  maxRetries = 3
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
      } else if (NON_RETRYABLE_STATUS.has(res.status)) {
        throw new Error(`HTTP ${res.status}`);
      } else {
        const ct = res.headers.get("content-type") ?? "";
        if (!ct.includes("json") && !ct.includes("ndjson")) {
          lastErr = new Error(
            `Proxy returned non-JSON response (HTTP ${res.status}, ${ct || "no content-type"})`
          );
        } else {
          return res;
        }
      }
    } catch (e) {
      if (
        e instanceof Error &&
        e.message.startsWith("HTTP ") &&
        NON_RETRYABLE_STATUS.has(Number(e.message.slice(5)))
      ) {
        throw e;
      }
      lastErr = e;
    }
    if (attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}
