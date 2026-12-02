import { describe, expect, it } from "vitest";
import { alignDatasetToIndex, routeDocIndex } from "./bulk";

describe("alignDatasetToIndex", () => {
  it("rewrites data_stream.dataset and event.dataset to the routing target", () => {
    const doc = alignDatasetToIndex(
      {
        data_stream: { type: "logs", dataset: "azure.functions", namespace: "default" },
        event: { dataset: "azure.functions" },
      },
      "logs-azure.cost_management-default"
    );
    expect(doc.data_stream.dataset).toBe("azure.cost_management");
    expect(doc.event.dataset).toBe("azure.cost_management");
  });

  it("also aligns data_stream.type to the index signal", () => {
    const doc = alignDatasetToIndex(
      { data_stream: { type: "logs", dataset: "apm", namespace: "default" } },
      "traces-apm-default"
    );
    expect(doc.data_stream.type).toBe("traces");
  });

  it("routes APM error docs to logs-apm.error, not traces-apm", () => {
    expect(
      routeDocIndex(
        { data_stream: { type: "logs", dataset: "apm.error", namespace: "default" } },
        "traces-apm-default"
      )
    ).toBe("logs-apm.error-default");
    expect(
      routeDocIndex(
        { data_stream: { type: "traces", dataset: "apm", namespace: "default" } },
        "traces-apm-default"
      )
    ).toBe("traces-apm-default");
  });

  it("leaves aligned docs and docs without data_stream untouched", () => {
    const aligned = { data_stream: { dataset: "aws.waf" }, event: { dataset: "aws.waf" } };
    expect(alignDatasetToIndex(aligned, "logs-aws.waf-default")).toEqual(aligned);
    const bare = { message: "x" };
    expect(alignDatasetToIndex(bare, "logs-aws.waf-default")).toEqual({ message: "x" });
  });
});
