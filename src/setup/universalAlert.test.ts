import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classicRuleToUniversal,
  groupingFieldsFromEsql,
  universalRuleRequestBody,
} from "../../scripts/_lib/universalAlert.mjs";

const RULE_DIRS = ["aws-custom-rules", "gcp-custom-rules", "azure-custom-rules"];

function classicRule(overrides: Record<string, unknown> = {}) {
  return {
    id: "cloudloadgen-example",
    name: "[CloudLoadGen] Example",
    rule_type_id: ".es-query",
    consumer: "alerts",
    schedule: { interval: "5m" },
    tags: ["cloudloadgen", "example"],
    enabled: false,
    params: {
      searchType: "esQuery",
      timeWindowSize: 15,
      timeWindowUnit: "m",
      threshold: [10],
      thresholdComparator: ">",
      esQuery: JSON.stringify({
        query: {
          bool: {
            filter: [
              { term: { "event.dataset": "aws.lambda_logs" } },
              {
                bool: {
                  should: [
                    { match_phrase: { message: "Rate exceeded" } },
                    { term: { "error.type": "TooManyRequestsException" } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
            must_not: [{ wildcard: { message: { value: "*Hit*" } } }],
          },
        },
      }),
      index: ["logs-aws.lambda_logs*"],
      timeField: "@timestamp",
    },
    investigationGuide: "# Example\n\nFirst paragraph of the guide.\n\n## Triage\nDetails.",
    relatedDashboards: ["AWS Lambda — Invocations & Performance"],
    ...overrides,
  };
}

describe("classicRuleToUniversal", () => {
  it("turns a count threshold into an ES|QL alert with a breach segment", () => {
    const rule = classicRuleToUniversal(classicRule());
    expect(rule.kind).toBe("alert");
    expect(rule.enabled).toBe(false);
    expect(rule.metadata.routing_tags).toEqual(["cloudloadgen", "example"]);
    expect(rule.metadata.description).toBe("First paragraph of the guide.");
    expect(rule.schedule).toEqual({ every: "5m", lookback: "15m" });
    expect(rule.query.base).toBe(
      'FROM logs-aws.lambda_logs* | WHERE event.dataset == "aws.lambda_logs" AND (message LIKE "*Rate exceeded*" OR error.type == "TooManyRequestsException") AND NOT (message LIKE "*Hit*") | STATS hits = COUNT(*)'
    );
    expect(rule.query.breach).toEqual({ segment: "WHERE hits > 10" });
    expect(rule.recovery).toEqual({ strategy: "no_breach" });
    expect(rule.no_data).toEqual({ strategy: "ignore" });
  });

  it("keeps each OR branch grouped when a branch itself contains AND", () => {
    const rule = classicRuleToUniversal(
      classicRule({
        params: {
          searchType: "esQuery",
          timeWindowSize: 15,
          timeWindowUnit: "m",
          threshold: [1],
          thresholdComparator: ">=",
          timeField: "@timestamp",
          index: ["logs-azure.entra_id*", "logs-azure.activitylogs*"],
          esQuery: JSON.stringify({
            query: {
              bool: {
                filter: [
                  {
                    bool: {
                      should: [
                        { term: { "azure.entra_id.riskLevel": "high" } },
                        {
                          bool: {
                            filter: [
                              { term: { "event.dataset": "azure.activity_log" } },
                              {
                                wildcard: {
                                  "azure.activity_log.operation_name": "*roleAssignments*",
                                },
                              },
                            ],
                          },
                        },
                      ],
                      minimum_should_match: 1,
                    },
                  },
                ],
              },
            },
          }),
        },
      })
    );
    expect(rule.query.base).toContain(
      '(azure.entra_id.riskLevel == "high" OR (event.dataset == "azure.activity_log" AND azure.activity_log.operation_name LIKE "*roleAssignments*"))'
    );
  });

  it("uses the first STATS BY aliases and ignores pipes inside strings", () => {
    const esql =
      'FROM logs-aws.openlineage* | STATS inputs = MV_CONCAT(VALUES(aws.openlineage.inputs), " | ") BY run_id = labels.pipeline_run_id, job = aws.openlineage.job.name | INLINE STATS baseline = PERCENTILE(duration_ms, 50) BY job | WHERE duration_ms > 2 * baseline';
    expect(groupingFieldsFromEsql(esql)).toEqual({ fields: ["run_id", "job"] });
  });
});

describe("universalRuleRequestBody", () => {
  it("omits loadgen-only fields and attaches the guide as a runbook", () => {
    const rule = classicRuleToUniversal(classicRule());
    const body = universalRuleRequestBody(rule, (title: string) =>
      title === "AWS Lambda — Invocations & Performance" ? "dash-1" : null
    );
    expect(body).not.toHaveProperty("id");
    expect(body).not.toHaveProperty("relatedDashboards");
    expect(body).not.toHaveProperty("investigationGuide");
    expect(body.artifacts).toEqual([
      { id: "runbook", type: "runbook", data: { content: rule.investigationGuide } },
      { id: "dashboard-1", type: "dashboard", data: { dashboard_id: "dash-1" } },
    ]);
  });
});

describe("shipped universal alert rules", () => {
  const rules = RULE_DIRS.flatMap((dir) => {
    const abs = join(process.cwd(), "installer", dir);
    return readdirSync(abs)
      .filter((name) => name.endsWith("-rules.json"))
      .flatMap((file) => {
        const data = JSON.parse(readFileSync(join(abs, file), "utf8"));
        return data.rules.map((rule: { id: string }) => ({ file: `${dir}/${file}`, rule }));
      });
  });

  it("loads the full catalog", () => {
    expect(rules.length).toBe(246);
  });

  it("matches the Kibana 9.6 Universal Alerting rule shape", () => {
    for (const { file, rule } of rules) {
      expect(rule.kind, file).toBe("alert");
      expect(rule.enabled, rule.id).toBe(false);
      expect(rule.metadata.routing_tags, rule.id).toEqual(rule.metadata.tags);
      expect(rule.metadata.routing_tags, rule.id).toContain("cloudloadgen");
      expect(rule.metadata.name.length, rule.id).toBeLessThanOrEqual(256);
      expect(rule.metadata.description?.length ?? 0, rule.id).toBeLessThanOrEqual(1024);
      expect(rule.query.base.startsWith("FROM "), rule.id).toBe(true);
      expect(rule.query.base.length, rule.id).toBeLessThanOrEqual(10000);
      expect(rule.recovery.strategy, rule.id).toBe("no_breach");
      expect(rule.no_data.strategy, rule.id).toBe("ignore");
      expect(rule.id, rule.id).toMatch(/^[a-zA-Z0-9_-]+$/);
      expect(rule).not.toHaveProperty("rule_type_id");
      expect(rule).not.toHaveProperty("params");
    }
  });
});
