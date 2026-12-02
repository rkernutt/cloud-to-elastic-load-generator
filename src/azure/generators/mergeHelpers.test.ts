import { describe, expect, it } from "vitest";
import { AZURE_METRICS_GENERATORS } from "./metrics/index.js";
import { AZURE_METRICS_DATASET_MAP } from "../data/elasticMaps.js";

describe("merged Azure metric variants", () => {
  it.each(["front-door", "virtual-machines"])(
    "%s: every variant doc carries the parent's dataset",
    (parent) => {
      const gen = AZURE_METRICS_GENERATORS[parent]!;
      const expected = AZURE_METRICS_DATASET_MAP[parent];
      for (let i = 0; i < 80; i++) {
        const out = gen(new Date().toISOString(), 0.1);
        for (const doc of Array.isArray(out) ? out : [out]) {
          const d = doc as Record<string, any>;
          expect(d.data_stream?.dataset).toBe(expected);
          expect(d.event?.dataset).toBe(expected);
        }
      }
    }
  );
});
