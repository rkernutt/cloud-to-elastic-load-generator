import { describe, expect, it } from "vitest";
import { AWS_CONFIG } from "../cloud/awsConfig";
import { AZURE_CONFIG } from "../cloud/azureConfig";
import { GCP_CONFIG } from "../cloud/gcpConfig";
import { SUPPORTING_CONFIG } from "../cloud/supportingConfig";
import type { ServiceItem } from "./serviceGroups";
import { METRIC_SERVICE_BLURBS } from "./metricServiceBlurbs";
import { serviceCardDescription } from "./serviceCardDescription";

const CLOUDS = [AWS_CONFIG, GCP_CONFIG, AZURE_CONFIG, SUPPORTING_CONFIG];

function walk(services: ServiceItem[], visit: (svc: ServiceItem) => void) {
  for (const svc of services) {
    visit(svc);
    if (svc.children?.length) walk(svc.children, visit);
  }
}

describe("service card descriptions", () => {
  it("gives every metrics-backed service a subtitle taken from its metrics", () => {
    for (const config of CLOUDS) {
      for (const id of config.metricsSupportedServiceIds) {
        const blurb = METRIC_SERVICE_BLURBS[config.id]?.[id];
        expect(blurb, `${config.id}/${id}`).toBeTruthy();
        expect(blurb!.length, `${config.id}/${id}`).toBeGreaterThan(2);
      }
    }
  });

  it("does not show a log sentence on the metrics grid", () => {
    for (const config of CLOUDS) {
      for (const group of config.serviceGroups) {
        walk(group.services, (svc) => {
          const metricsDisabled =
            !config.metricsSupportedServiceIds.has(svc.id) && !svc.id.endsWith("-chain");
          const shown = serviceCardDescription(
            config.id,
            "metrics",
            svc.id,
            svc.desc,
            metricsDisabled
          );
          if (metricsDisabled) {
            expect(shown, svc.id).toBe("No metrics for this service");
            return;
          }
          if (svc.id.endsWith("-chain")) {
            expect(shown, svc.id).toBe(svc.desc);
            return;
          }
          expect(shown, svc.id).toBe(METRIC_SERVICE_BLURBS[config.id][svc.id]);
          if (/\blogs?\b/i.test(svc.desc)) {
            expect(shown, svc.id).not.toBe(svc.desc);
          }
        });
      }
    }
  });

  it("keeps the catalog sentence for logs and describes EC2 metrics as CPU metrics", () => {
    expect(serviceCardDescription("aws", "logs", "ec2", "System & auth logs", false)).toBe(
      "System & auth logs"
    );
    const metrics = serviceCardDescription("aws", "metrics", "ec2", "System & auth logs", false);
    expect(metrics).toContain("CPU");
    expect(metrics).toContain("network");
    expect(metrics).not.toMatch(/auth logs/i);
  });
});
