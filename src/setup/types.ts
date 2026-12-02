export interface PipelineEntry {
  id: string;
  /** Present on generated Azure / M365 ingest pipeline entries */
  dataset?: string;
  group: string;
  description: string;
  processors: unknown[];
  on_failure?: unknown[];
}

export interface MlJobEntry {
  id: string;
  description: string;
  job: Record<string, unknown>;
  datafeed: Record<string, unknown>;
}

export interface MlJobFile {
  group: string;
  description: string;
  jobs: MlJobEntry[];
}

export interface DashboardDef {
  title: string;
  id?: string;
  spaces?: string[];
  [key: string]: unknown;
}

export interface AlertRuleEntry {
  id: string;
  /** Created disabled. The setup wizard can enable rules after install. */
  enabled: boolean;
  /** Universal Alerting mode. `alert` tracks a lifecycle until recovery. */
  kind: "alert";
  metadata: {
    name: string;
    description?: string;
    tags: string[];
    /** Links the rule to an action policy that matches this tag. */
    routing_tags: string[];
  };
  schedule: { every: string; lookback: string };
  time_field: string;
  query: {
    base: string;
    breach?: { segment: string };
  };
  recovery: { strategy: "no_breach" };
  no_data: { strategy: "ignore" };
  grouping?: { fields: string[] };
  builder?: { type: string };
  /**
   * Dashboard titles resolved at install time into Universal Alerting
   * dashboard artifacts. Not sent to the API as-is. Titles the user did
   * not install are skipped.
   */
  relatedDashboards?: string[];
  /**
   * Markdown investigation guide. Installers send it as a `runbook` artifact.
   * Also indexed into `kb-cloudloadgen-soc`. Full guides live in `docs/runbooks/`.
   */
  investigationGuide?: string;
}

export interface AlertRuleFile {
  group: string;
  description: string;
  rules: AlertRuleEntry[];
}

export interface SecurityDetectionRule {
  rule_id: string;
  name: string;
  description: string;
  type: string;
  language: string;
  query: string;
  index: string[];
  severity: string;
  risk_score: number;
  threat?: unknown[];
  tags?: string[];
  false_positives?: string[];
  interval?: string;
  from?: string;
  enabled?: boolean;
  max_signals?: number;
  note?: string;
}

export interface SecurityDetectionRuleFile {
  description: string;
  rules: SecurityDetectionRule[];
}

export interface CloudSetupBundle {
  pipelines: PipelineEntry[];
  mlJobFiles: MlJobFile[];
  dashboards: DashboardDef[];
  alertRuleFiles: AlertRuleFile[];
  securityDetectionRuleFiles?: SecurityDetectionRuleFile[];
  fleetPackage: string;
  fleetPackageLabel: string;
  showApmToggle: boolean;
}
