import { METRIC_SERVICE_BLURBS } from "./metricServiceBlurbs";

/**
 * Subtitle under a service name on the Services grid.
 * Logs and traces keep the hand-written catalog sentence.
 * Metrics mode describes the metrics generator, or says the service has none.
 * Chain scenarios stay on their catalog sentence: one selection emits logs, metrics, and traces.
 */
export function serviceCardDescription(
  cloudId: string,
  eventType: string,
  serviceId: string,
  catalogDesc: string,
  metricsDisabled: boolean
): string {
  if (eventType !== "metrics") return catalogDesc;
  if (serviceId.endsWith("-chain")) return catalogDesc;
  if (metricsDisabled) return "No metrics for this service";
  return METRIC_SERVICE_BLURBS[cloudId]?.[serviceId] || "Cloud metrics";
}
