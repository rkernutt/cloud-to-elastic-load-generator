/**
 * Short service-card subtitles derived from the metric names a generator emits.
 * Logs mode keeps the catalog `desc`. Metrics mode must not reuse that log sentence.
 */

const SKIP_KEYS = new Set([
  "report",
  "period",
  "refresh_date",
  "day",
  "metrics",
  "labels",
  "dimensions",
]);

const GENERIC_WORDS = new Set([
  "bytes",
  "ops",
  "count",
  "counts",
  "utilization",
  "util",
  "usage",
  "total",
  "avg",
  "sum",
  "max",
  "min",
  "percent",
  "percentage",
  "rate",
  "ms",
  "seconds",
  "second",
  "failed",
  "failure",
  "failures",
  "in",
  "out",
  "read",
  "write",
  "packets",
  "packet",
  "balance",
  "charged",
  "surplus",
  "no",
  "token",
  "system",
  "active",
  "inactive",
  "user",
  "users",
  "services",
  "value",
]);

const ACRONYMS = new Set([
  "API",
  "CPU",
  "EBS",
  "GPU",
  "IO",
  "IOPS",
  "NAT",
  "NLB",
  "SQL",
  "TCP",
  "TLS",
  "VM",
  "VPN",
  "WAF",
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isCloudWatchStat(v: unknown): boolean {
  if (!isRecord(v)) return false;
  return typeof v.avg === "number" || typeof v.sum === "number" || typeof v.max === "number";
}

function isCountLeaf(v: unknown): boolean {
  if (!isRecord(v) || isCloudWatchStat(v)) return false;
  const keys = Object.keys(v);
  return keys.length > 0 && keys.length <= 2 && keys.every((k) => k === "count" || k === "value");
}

function harvest(node: unknown, out: Set<string>, path: string[]): void {
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (SKIP_KEYS.has(key)) {
      harvest(value, out, path);
      continue;
    }
    if (typeof value === "number") {
      const generic = new Set([
        "byte",
        "bytes",
        "count",
        "value",
        "total",
        "sum",
        "avg",
        "min",
        "max",
      ]);
      if (generic.has(key.toLowerCase())) {
        const ancestor = [...path]
          .reverse()
          .find(
            (part) =>
              !generic.has(part.toLowerCase()) &&
              !GENERIC_WORDS.has(part.toLowerCase()) &&
              !SKIP_KEYS.has(part) &&
              !["used", "usage"].includes(part.toLowerCase())
          );
        if (ancestor) out.add(ancestor);
      } else if (!["namespace", "unit"].includes(key.toLowerCase())) {
        out.add(key);
      }
      continue;
    }
    if (isCloudWatchStat(value)) {
      out.add(key);
      continue;
    }
    if (isCountLeaf(value)) {
      const label = [...path, key]
        .reverse()
        .find((part) => !GENERIC_WORDS.has(part.toLowerCase()) && !SKIP_KEYS.has(part));
      if (label) out.add(label);
      continue;
    }
    harvest(value, out, [...path, key]);
  }
}

/** Metric names present on one generated document. */
export function metricNamesFromDoc(doc: unknown): string[] {
  if (!isRecord(doc)) return [];
  const names = new Set<string>();
  const visit = (node: unknown, depth: number) => {
    if (!isRecord(node) || depth > 4) return;
    if (isRecord(node.metrics)) harvest(node.metrics, names, []);
    for (const value of Object.values(node)) visit(value, depth + 1);
  };
  visit(doc, 0);
  return [...names];
}

const TOKEN_RULES: Array<[RegExp, string]> = [
  [/statuscheck/, "status checks"],
  [/cpucredit|cpusurplus/, "CPU credits"],
  [/gpumemory/, "GPU memory"],
  [/gpu/, "GPU"],
  [/cpu/, "CPU"],
  [/filesystem/, "filesystem"],
  [/memory|jvm/, "memory"],
  [/network|packet|bandwidth/, "network"],
  [/ebs/, "EBS"],
  [/iops/, "IOPS"],
  [/disk|volume/, "disk"],
  [/latency|duration|elapsed/, "latency"],
  [/throttl/, "throttles"],
  [/5xx/, "5xx errors"],
  [/4xx/, "4xx errors"],
  [/3xx/, "3xx responses"],
  [/2xx/, "2xx responses"],
  [/invoc/, "invocations"],
  [/error|fail|denied/, "errors"],
  [/request/, "requests"],
  [/connection|connect/, "connections"],
  [/imds|metadatano/, "IMDS"],
  [/replic/, "replication"],
  [/storage|bucketsize|freeable/, "storage"],
  [/byte|throughput/, "throughput"],
  [/signin|login/, "sign-ins"],
  [/health/, "health"],
  [/session/, "sessions"],
  [/quer(?:y|ies)/, "queries"],
  [/message/, "messages"],
  [/record/, "records"],
  [/execution/, "executions"],
  [/task/, "tasks"],
  [/node/, "nodes"],
  [/pod/, "pods"],
  [/finding/, "findings"],
  [/certificate/, "certificates"],
  [/object/, "objects"],
];

const FILLER_WORDS = new Set([
  ...GENERIC_WORDS,
  "number",
  "of",
  "all",
  "the",
  "per",
  "by",
  "to",
  "from",
  "and",
  "a",
  "an",
  "xx",
  "num",
  "httpcode",
  "target",
  "elb",
]);

function metricWords(metricName: string): string[] {
  let leaf = metricName;
  if (leaf.includes("/")) {
    const parts = leaf.split("/").filter((part) => part && !part.includes("googleapis.com"));
    leaf = parts.slice(-2).join(" ");
  }
  return leaf
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([0-9]+)([A-Za-z])/g, "$1 $2")
    .replace(/([A-Za-z])([0-9]+)/g, "$1 $2")
    .replace(/[._%-]+/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

export function familyLabel(metricName: string): string {
  const words = metricWords(metricName);
  const compact = words.join("");
  const spaced = words.join(" ");
  for (const [pattern, label] of TOKEN_RULES) {
    if (pattern.test(compact) || pattern.test(spaced)) return label;
  }

  const kept = words.filter((word) => !FILLER_WORDS.has(word));
  const use = kept.length ? kept : words.filter((word) => word.length > 2);
  return use
    .slice(0, 2)
    .map((word) => {
      const upper = word.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      return word;
    })
    .join(" ");
}

const MAX_FAMILIES = 6;

/** Stable comma-separated subtitle, capped so a service card can show it. */
export function summarizeMetricNames(names: Iterable<string>): string {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const label = familyLabel(name).trim();
    if (!label || label.length < 2 || !/[a-z0-9]/i.test(label)) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
    if (labels.length >= MAX_FAMILIES) break;
  }
  return labels.join(", ");
}
