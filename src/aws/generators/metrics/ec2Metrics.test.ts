import { describe, expect, it } from "vitest";
import { ELASTIC_METRICS_DATASET_MAP } from "../../../data/elasticMaps";
import { awsBulkIndexName } from "../../../cloud/indexNaming";
import { generateEc2Metrics } from "./compute";

describe("EC2 metrics match the Elastic AWS integration", () => {
  it("routes into metrics-aws.ec2_metrics-default", () => {
    expect(ELASTIC_METRICS_DATASET_MAP.ec2).toBe("aws.ec2_metrics");
    expect(awsBulkIndexName("metrics-aws", "aws.ec2_metrics")).toBe(
      "metrics-aws.ec2_metrics-default"
    );
  });

  it("emits the pre-pipeline document the EC2 metrics data stream expects", () => {
    const docs = generateEc2Metrics(new Date().toISOString(), 0);
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) {
      expect(doc.data_stream).toMatchObject({ type: "metrics", dataset: "aws.ec2_metrics" });
      expect(doc.event).toMatchObject({ dataset: "aws.ec2_metrics", module: "aws" });
      expect(doc.aws.cloudwatch?.namespace).toBe("AWS/EC2");
      expect(doc.aws.dimensions?.InstanceId).toMatch(/^i-/);
      expect(doc.aws.dimensions?.InstanceType).toBeTruthy();
      expect(doc.aws.dimensions?.ImageId).toMatch(/^ami-/);
      expect(doc.aws.dimensions?.AutoScalingGroupName).toBeTruthy();
      expect(doc.aws.ec2.dimensions).toBeUndefined();
      expect(doc.cloud.instance).toEqual({ id: doc.aws.dimensions?.InstanceId });
      expect(doc.cloud.machine).toEqual({ type: doc.aws.dimensions?.InstanceType });
      expect(doc.cloud.availability_zone).toMatch(/^[a-z]{2}-[a-z]+-\d[a-c]$/);
      expect(doc.metricset).toMatchObject({ name: "cloudwatch", period: 300_000 });
      expect(doc.agent.id).toEqual(expect.any(String));

      const cpu = doc.aws.ec2.metrics.CPUUtilization as { avg: number; sum?: number };
      expect(cpu.avg).toEqual(expect.any(Number));
      expect(cpu.sum).toBeUndefined();
      const netIn = doc.aws.ec2.metrics.NetworkIn as { sum: number; rate: number };
      expect(netIn.sum).toEqual(expect.any(Number));
      expect(netIn.rate).toEqual(expect.any(Number));
      expect(doc.aws.ec2.metrics.StatusCheckFailed).toEqual({ avg: expect.any(Number) });
      expect(doc.aws.ec2.metrics).not.toHaveProperty("EBSReadBytes");
      expect(doc.aws.ec2.metrics).not.toHaveProperty("MetadataNoToken");
      expect(doc).not.toHaveProperty("host");
    }
  });
});
