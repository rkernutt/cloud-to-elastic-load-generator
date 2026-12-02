import { describe, expect, it } from "vitest";
import { AWS_CONFIG } from "./awsConfig";
import { GCP_CONFIG } from "./gcpConfig";
import { AZURE_CONFIG } from "./azureConfig";
import { SUPPORTING_CONFIG } from "./supportingConfig";

describe("metrics-supported services", () => {
  it.each([AWS_CONFIG, GCP_CONFIG, AZURE_CONFIG, SUPPORTING_CONFIG])(
    "$id: every metrics-supported id has a metrics generator",
    async (config) => {
      const generators = await config.loadMetricsGenerators();
      const missing = [...config.metricsSupportedServiceIds].filter((id) => !generators[id]);
      expect(missing).toEqual([]);
    }
  );
});
