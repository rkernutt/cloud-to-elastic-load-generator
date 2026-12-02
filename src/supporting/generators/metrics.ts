import { generateEntraIdDedicatedExtendedMetrics } from "../../azure/generators/metrics/dedicatedExtended.js";
import { generateManagedAdMetrics } from "../../gcp/generators/metrics/governance.js";
import { M365_METRICS_GENERATORS } from "../../m365/generators/metrics/index.js";

export const SUPPORTING_METRICS_GENERATORS: Record<
  string,
  (ts: string, er: number) => unknown | unknown[]
> = {
  "entra-id": generateEntraIdDedicatedExtendedMetrics,
  "managed-ad": generateManagedAdMetrics,
  ...M365_METRICS_GENERATORS,
};
