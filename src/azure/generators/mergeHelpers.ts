/**
 * Randomly blend Azure child service log/metric shapes under a parent resource.
 */
import { rand } from "../../helpers";
import type { EcsDocument } from "./helpers.js";
import type { MetricGenerator } from "../../aws/generators/types.js";

export function mergeAzureLogVariants(
  variants: Array<(ts: string, er: number) => EcsDocument | EcsDocument[]>
): (ts: string, er: number) => EcsDocument | EcsDocument[] {
  return (ts: string, er: number) => rand(variants)(ts, er);
}

/** Variant docs are shipped to the parent's data stream, so they must carry the parent's dataset. */
export function mergeAzureMetricVariants(
  variants: MetricGenerator[],
  parentDataset?: string
): MetricGenerator {
  return (ts: string, er: number) => {
    const out = rand(variants)(ts, er);
    if (!parentDataset) return out;
    for (const doc of Array.isArray(out) ? out : [out]) {
      const d = doc as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      if (d.data_stream) d.data_stream.dataset = parentDataset;
      if (d.event) d.event.dataset = parentDataset;
    }
    return out;
  };
}
