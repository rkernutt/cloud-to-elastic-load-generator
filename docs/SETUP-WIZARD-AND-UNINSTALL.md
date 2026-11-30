# Setup wizard and uninstall behavior

The **Setup** step in the web UI installs or removes Elastic assets for the vendor you chose on **Start** (AWS, GCP, Azure, or Supporting Services). Assets are organised as **Cloud Loadgen Integrations** — each service gets a bundle of ingest pipelines, data stream templates, Kibana dashboards, ML anomaly detection jobs, and alerting rules, all installed together. CLI equivalents live under `installer/` — see [installer/README.md](../installer/README.md).

---

## Cloud Loadgen Integrations

Each service integration can include:

| Asset                         | Description                                                           | API                                           |
| ----------------------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| **Ingest pipeline**           | Parses and routes logs into the correct data stream; TSDS for metrics | Elasticsearch Ingest Pipeline API             |
| **Data stream templates**     | `logs-*` and `metrics-*` data views for dashboard panels              | Kibana Saved Objects API                      |
| **Kibana dashboard**          | ES\|QL Lens panels tailored to the service                            | Kibana Dashboards API or Saved Objects import |
| **ML anomaly detection jobs** | Detect error spikes, latency anomalies, rare activity                 | Elasticsearch ML API                          |
| **Alerting rules**            | Elasticsearch query-based rules for critical patterns                 | Kibana Alerting API                           |

### The `cloudloadgen` tag

Every installed asset is tagged or labelled **`cloudloadgen`**:

- **Dashboards** — Kibana saved-object tag (deterministic id: `kibana-tag:cloudloadgen`). Filter in **Kibana → Stack Management → Saved Objects → Tags → cloudloadgen** to see all load-generator dashboards
- **ML jobs** — `cloudloadgen` in job description and custom settings metadata
- **Ingest pipelines** — `cloudloadgen` in pipeline description
- **Alerting rules** — tagged with `cloudloadgen` (plus service-specific tags like `data-pipeline`)

This makes it easy to **view**, **bulk-edit**, or **bulk-delete** all load-generator assets in Kibana without affecting production objects.

### Service categories

The Setup page groups integrations by **service category**:

| Category                | Examples                                                                       |
| ----------------------- | ------------------------------------------------------------------------------ |
| Compute                 | Lambda, EC2, ECS, EKS, Cloud Functions, AKS, Virtual Machines                  |
| Networking              | ELB, CloudFront, WAF, Cloud Load Balancing, Azure Firewall                     |
| Storage                 | S3, EBS, Cloud Storage, Blob Storage                                           |
| Databases               | DynamoDB, RDS, Aurora, Cloud SQL, Cosmos DB                                    |
| Streaming & Messaging   | Kinesis, SQS, SNS, Pub/Sub, Event Hubs, Service Bus                            |
| Analytics               | EMR, Glue, Athena, BigQuery, Dataproc, Synapse                                 |
| AI & Machine Learning   | SageMaker, Bedrock, Vertex AI, OpenAI                                          |
| Security & Identity     | GuardDuty, Security Hub, Cloud Armor, Entra ID, Sentinel                       |
| Developer Tools         | CodeBuild, X-Ray, Cloud Build, Azure Pipeline                                  |
| IoT                     | IoT Core, IoT Hub                                                              |
| Management & Governance | CloudWatch, CloudFormation, Cloud Monitoring, Azure Monitor                    |
| End User & Media        | WorkSpaces, Connect, Media Services                                            |
| Advanced Data Types     | Data & Analytics Pipeline, ServiceNow CMDB, CSPM/KSPM, chained event scenarios |

Categories are collapsible, making it easy to navigate large catalogs (**220** AWS services, **137** GCP, **134** Azure, **11** Supporting — see `src/data/serviceGroups.ts` and the matching GCP/Azure/Supporting service group files). Supporting Services (Entra ID, M365, Managed AD, O365 metrics, ServiceNow CMDB, Rubrik) are a standalone fourth vendor on the Start page, separate from the three cloud providers.

---

## Installing into a Kibana space (multitenancy)

Customers who use [Kibana spaces](https://www.elastic.co/guide/en/kibana/current/xpack-spaces.html) to separate tenants/teams can install Cloud Loadgen assets into a non-default space.

**Discovery.** When you click **Test Connection** on the **Start** page, the wizard also calls Kibana `GET /api/spaces/space` and populates a **Kibana Space** dropdown. The list reflects exactly the spaces your API key can see. If the API isn't reachable (missing privileges, Spaces feature disabled), it degrades gracefully to just the **Default** space — the connection itself still succeeds.

**What honours the selected space.** Picking a non-default space routes the space-aware Kibana APIs through the `/s/<space-id>` prefix, on both install and uninstall:

| Asset                             | Space-aware?       | Notes                                                           |
| --------------------------------- | ------------------ | --------------------------------------------------------------- |
| Dashboards / saved objects / tags | **Yes**            | `/s/<space>/api/saved_objects/...`, `/s/<space>/api/dashboards` |
| Alerting rules                    | **Yes**            | `/s/<space>/api/alerting/...`                                   |
| Security detection rules          | **Yes**            | `/s/<space>/api/detection_engine/...`                           |
| SLO definitions                   | **Yes**            | `/s/<space>/api/observability/slos`                             |
| Workflows                         | **Yes**            | `/s/<space>/api/workflows`                                      |
| Agent Builder tools/agents        | **Yes**            | `/s/<space>/api/agent_builder/...`                              |
| Fleet / APM / CSPM integrations   | No — global        | Package install is cluster-wide regardless of space             |
| Ingest pipelines                  | No — Elasticsearch | Cluster object, not space-scoped                                |
| ML anomaly detection jobs         | No — Elasticsearch | Created globally; visible in every space's ML app               |

The install log prints a `Target Kibana space:` line whenever a non-default space is selected, so you can confirm where assets landed.

> **Scope.** The dropdown only offers **discovered** spaces — the wizard never creates spaces. Create the space in Kibana first (**Stack Management → Spaces**), then re-run **Test Connection** to pick it up. The selector is offered on all deployment types (self-managed, Cloud Hosted, and Serverless).

---

## Installing from the CLI

**Per-service bundles (AWS CLI):**

```bash
npm run setup:aws-loadgen-packs
```

This installs the pipeline, dashboard, ML jobs, and alerting rules for each AWS service you select in one run. All assets are tagged `cloudloadgen`.

There is **no** GCP or Azure equivalent CLI bundle — use the **individual asset installers** in the table below for those clouds, or the web UI **Setup** step (same integrations for AWS, GCP, and Azure).

**Individual asset installers** are also available if you only need one type:

| Cloud | Pipelines                       | Dashboards                       | ML Jobs                       |
| ----- | ------------------------------- | -------------------------------- | ----------------------------- |
| AWS   | `npm run setup:aws-pipelines`   | `npm run setup:aws-dashboards`   | `npm run setup:aws-ml-jobs`   |
| GCP   | `npm run setup:gcp-pipelines`   | `npm run setup:gcp-dashboards`   | `npm run setup:gcp-ml-jobs`   |
| Azure | `npm run setup:azure-pipelines` | `npm run setup:azure-dashboards` | `npm run setup:azure-ml-jobs` |

---

## Selecting assets in the web UI

You do **not** have to install everything.

- **Filter** — One search box narrows all integrations across categories.
- **Per-service choice** — Expand a category, then select individual services. Each service shows what it includes (pipeline, dashboard, N ML jobs, alerting rules).
- **Select visible / Clear visible** — Applies to whatever the filter currently shows.
- **Align with Services step** — Uses the services you selected on the **Services** page (log/metrics services, or trace services when the app is in traces mode) to pre-select matching integrations. Matching uses dataset IDs, pipeline naming, dashboard titles, and ML job metadata — it is **heuristic**. If nothing matches, adjust Services or pick assets manually.

The **Services** catalog (order and labels) for each cloud lives in `src/data/serviceGroups.ts` (AWS) and the corresponding `src/gcp/data/serviceGroups.ts` / `src/azure/data/serviceGroups.ts` files.

When you switch cloud vendor on **Start**, the Setup page **remounts** and selections reset to "all selected" for that cloud's bundle.

### Knowing what ran and what didn't

Each install run starts by emitting a one-line plan summary so the activity log always tells you which top-level rows took effect:

```
── Install run started 05/05/2026, 14:59:14 ──
Plan: install AWS integration, APM integration, 223 dashboards, 402 ML jobs, 118 alerting rules.
Skipping (toggles off): alert-enrichment Workflow.
Installing AWS Integration…
…
```

If a row is unticked at install time it shows up under "Skipping" with the same wording as the row label. The alert-enrichment **Workflow** row is opt-in (default off), so if you don't see `Installing alert-enrichment Workflow…` in the log it's because the toggle was off, not because anything failed. Tick the row, set `emailConnector` / `notifyTo` if needed, and re-run Install.

---

## Post-install options

Below the Cloud Loadgen Integrations row, a **Post-install options** panel provides two toggles:

| Toggle                                  | Default | What it does                                                                                                                             |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Enable alerting rules after install** | Off     | After all alerting rules are created, calls `POST /api/alerting/v2/rules/{id}/_enable` on each rule so they begin evaluating immediately |
| **Start ML jobs after install**         | Off     | After all ML jobs are created, opens each anomaly detector (`/_open`) and starts its datafeed (`/_start`) so analysis begins immediately |

Both toggles are disabled when Cloud Loadgen Integrations is toggled off. When off (the default), rules are created disabled and ML jobs are created in a closed state — you can enable/start them later from Kibana.

### ServiceNow CMDB Integration

A dedicated toggle for **ServiceNow CMDB Integration** is available in the Setup wizard under the **Advanced Data Types** category. When enabled, the installer adds the `servicenow` Fleet integration package alongside the cloud vendor integration. This enables Elastic's ServiceNow data views and allows cross-index correlation between pipeline alerts and CMDB records (CI ownership, support groups, open incidents, change requests). ServiceNow CMDB logs are shipped to `logs-servicenow.event-*`.

### Alert-enrichment Workflow

The wizard includes a dedicated **Alert-enrichment Workflow** row that installs the bundled [`workflows/data-pipeline-alert-enrichment.yaml`](../workflows/data-pipeline-alert-enrichment.yaml) Kibana Workflow via `POST /api/workflows` (the bulk create endpoint introduced in Stack 9.5; older `_workflows` paths returned 404 on Serverless). When you toggle the row on, two text fields appear so you can override:

- **`emailConnector`** — defaults to `elastic-cloud-email`. As soon as you toggle the row on (and the cluster connection is established), the wizard probes `/api/actions/connectors` and pre-fills this field with whatever preconfigured `.email` connector it finds — `elastic-cloud-email` on Cloud Hosted / Serverless, your `kibana.yml`-preconfigured connector on self-managed, or no change with a "Missing" hint pointing at `kibana.yml` if none is provisioned. You can override the value by typing into the field; once edited, the probe will not stomp your change.
- **`notifyTo`** — the email recipient.

Behaviour:

- The wizard auto-detects Kibana 9.4+ from `/api/status` and substitutes the legacy `kibana.createCaseDefaultSpace` step for the new `cases.createCase` step. On 9.3 it leaves the YAML alone.
- The proactive `/api/actions/connectors` probe runs once per toggle-on so the resolved connector is visible in the UI before install.
- A second pre-flight call to `/api/actions/connector/{emailConnector}` runs at install time and warns (without blocking) when the connector is missing — the workflow's own pre-flight guard catches the failure cleanly at run-time too.
- Reinstall replaces the existing workflow rather than duplicating it.
- The Uninstall path removes the workflow when this row is enabled.

> **The wizard does not create an action policy.** Universal Alerting rules do not store notification actions, and the wizard never modifies rules. After install, create an action policy under **Observability → Alerting → Action policies** that matches a routing tag such as `data-pipeline` or `cloudloadgen` and invokes the workflow. Also review the YAML's notification step (switch to Slack / Teams / PagerDuty / ServiceNow ITSM / Opsgenie / webhook by uncommenting one of the alternative blocks if email isn't right for you). The wizard log surfaces both reminders after a successful install. Full instructions: [workflow-deployment.md → Attaching the workflow to alerting rules](./workflow-deployment.md#attaching-the-workflow-to-alerting-rules).

The same logic ships as a headless CLI: `npm run setup:workflow`. And the YAML asset is mirrored to [`assets/workflows/`](../assets/workflows/) for clusters where the Workflows API is unavailable — paste it into Stack Management → Workflows → Create. Full deployment guide and licence requirements: [docs/workflow-deployment.md](./workflow-deployment.md).

### ML Training Mode

The **Ship** page provides an **ML Training Mode** that automates the full ML anomaly detection workflow: **reset → baseline → learning wait → anomaly injection → stabilise & freeze**. The reset phase clears stale model state from previous runs to prevent score renormalization. The optional "Stop datafeeds after training" toggle (on by default) freezes anomaly scores by stopping datafeeds after the stabilisation period. See the [README](../README.md#ml-training-mode) for configuration details. This feature is independent of Setup and works with any combination of installed assets.

---

## Serverless use-case selector

The **Start** (Connection) page detects Serverless deployments (`build_flavor: "serverless"`) and presents an **Elastic use-case** selector:

| Use Case          | CSPM/KSPM | Security chains | Observability features | Search features |
| ----------------- | --------- | --------------- | ---------------------- | --------------- |
| **Security**      | Yes       | Yes             | Yes                    | Yes             |
| **Observability** | No        | Limited         | Yes                    | Yes             |
| **Elasticsearch** | No        | Limited         | Limited                | Yes             |

The chosen use case restricts which services, integrations, and advanced data types appear in the Setup and Services pages. For example, CSPM/KSPM is only available on **Security** Serverless projects because the `cloud_security_posture` Fleet package is not available on Observability or Elasticsearch projects.

Incompatibility notes are also shown inline in the Setup and Advanced Data Types sections.

---

## Session persistence

- **Setup install/uninstall log** — If the app passes a persistence key (unified UI does), the Setup step log is stored in **sessionStorage** and survives a **tab refresh** in the same browsing session. It does not survive closing the tab/window.
- **Ship activity log** — Same idea under a separate key per cloud.

---

## Uninstall mode

Turn on **Uninstall/Reinstall mode** to remove or reinstall selected assets. Pipeline and ML uninstall use Elasticsearch APIs. Integration uninstall uses Fleet. Dashboard uninstall uses Kibana saved-object delete APIs **when the deployment allows them**.

---

## Elastic Cloud Serverless: Kibana saved objects

Elastic **Cloud Serverless** projects use a **restricted Kibana HTTP surface** compared to stateful (hosted or self-managed) stacks. That affects **custom dashboards** in the Setup wizard because they are Kibana saved objects.

### What Elastic documents

For Serverless, the documented **Saved objects** API group is mainly **export** and **import**:

- [Saved objects (Serverless API)](https://www.elastic.co/docs/api/doc/serverless/group/endpoint-saved-objects)

Broader saved-object **CRUD** (for example `GET` / `PUT` / `DELETE` on `/api/saved_objects/dashboard/…`) is **not** part of that minimal list.

### No setting to "turn on" DELETE / GET / PUT

- Serverless **does not expose** user-editable `kibana.yml` (or equivalent) to re-enable full saved-object APIs.
- There is **no documented Elastic Cloud org/project toggle** that restores stateful-style saved-object **delete** or **update** for arbitrary automation.
- If an API returns **400** with **"not available with the current configuration"**, that is a **product limit**, not something fixed by a stronger API key.

### Dashboard uninstall on Serverless

On some Serverless Kibana deployments, saved-object **delete** routes exist but return **400 Bad Request**. In that case this app **cannot** remove dashboards via the API. The Setup UI detects that pattern, **stops after the first hit**, and explains the limitation.

**What to do:**

1. Remove dashboards in **Kibana** — e.g. **Management → Saved Objects** (filter by tag `cloudloadgen`), or the **Dashboards** app.
2. Or use a **stateful** deployment (Elastic Cloud Hosted or self-managed) where those APIs are available.

### Dashboard reinstall / update on Serverless

**Uninstall & reinstall** cannot clear dashboards first when delete is blocked. The web UI implements supported combinations (Dashboards API when present, otherwise saved-object **import**, then conflict handling). If both delete and in-place update are blocked, use the **Kibana UI** or a **stateful** stack.

### Other Setup assets

**Pipelines**, **ML jobs**, and **alerting rules** use **Elasticsearch** APIs and are **not** subject to this Kibana saved-object restriction.

---

## Dashboard installation — 3-tier fallback

The installer uses a robust 3-tier strategy for dashboard installation:

1. **Dashboards API** (`POST /api/dashboards`) — preferred on Kibana 9.4+
2. **Saved Objects CRUD** (`POST /api/saved_objects/dashboard/:id` for new, `PUT` for updates) — primary fallback, used on Cloud Hosted Kibana 9.x where the Dashboards API may return 400 or 404
3. **NDJSON import** (`POST /api/saved_objects/_import`) — last resort, used when both (1) and (2) are unavailable

All dashboards include a `version: 1` attribute in their saved-object payload for Kibana 9.x compatibility. The `cloudloadgen` tag is created explicitly before dashboard import.

### Why Serverless typically falls back to tier 2

You'll see this info line in the activity log when installing on Elastic Cloud Serverless:

> `Note: POST /api/dashboards isn't available on this deployment yet (typical for current Serverless project types) — falling back to the saved-objects route. Both paths produce identical dashboards; this just makes one HTTP call per dashboard instead of a single bulk call.`

`POST /api/dashboards` is the Kibana Dashboards REST API introduced for stateful Stack 9.4+. On Serverless it has rolled out unevenly across project types (Observability / Security / Elasticsearch) and against pinned Kibana versions, and it validates panel payloads more strictly than the saved-objects route. Common failure modes:

- **404 Not Found** — the route hasn't been promoted yet on this project type.
- **400 "types that failed validation"** or **400 "request body.panels"** — the dashboard's saved-object panel state was authored against the legacy schema.

Tier 2 (`POST /api/saved_objects/dashboard/{id}`) handles all of these correctly and produces an identical dashboard, so the installer transparently falls through and surfaces a single info note. There's no functional difference for the user — every dashboard still installs, gets the `cloudloadgen` tag, and lands in **Kibana → Dashboards**.

---

## Alerting rules — compatibility

The 246 rules in `installer/{aws,gcp,azure}-custom-rules/*.json` (118 AWS, 66 Azure, 62 GCP) are [Kibana 9.6 Universal Alerting](https://www.elastic.co/docs/explore-analyze/alerting/esql/system-overview) rules. Installers create them with `PUT /api/alerting/v2/rules/{id}`. Each rule is `kind: alert`, evaluates an ES|QL query, and is created disabled. They appear under **Observability → Alerting**, which is separate from classic Stack Management rules. Elastic Security detection rules are unchanged and still install through the Detection Engine API.

Every rule carries the routing tag `cloudloadgen`. An action policy that matches that tag can invoke a workflow for all of these alerts without editing each rule.

### Alerts stay active for the lookback window

Each rule sets `schedule.lookback` (15m for most rules, 30m for a few) and `recovery.strategy: no_breach`. Every run evaluates the whole lookback, so an alert stays active until the matching documents age out of that window. `no_data.strategy: ignore` keeps a quiet source from closing the alert on its own. Rules ship without a notification action. Attach notifications with an action policy, not by editing the rule.

### Linked dashboards on alerts

Every chained-scenario rule ships with a `relatedDashboards` field listing the dashboard titles that give that rule's alerts the most useful context. At install time the wizard, `npm run setup:alert-rules`, and the standalone-asset exporter all resolve those titles to the deterministic dashboard saved-object IDs that this project ships and emit them as Universal Alerting artifacts (`type: dashboard`, `data.dashboard_id`). The rule's `investigationGuide` is sent as a `runbook` artifact.

When an alert fires, the **Alert Details** page surfaces a **Related dashboards** tab. Each rule links its **chain overview dashboard first** (so the on-call lands on the chain context immediately) and then **one or more service-specific dashboards** that match the rule's primary dataset — e.g. the AWS S3 mass-access rule links `Data Exfiltration Chain — overview`, `AWS CloudTrail — API Activity`, **and** `Amazon S3 — Access & Errors`. Multi-source correlation rules (the chain "burst" / "full chain" rules) deliberately link only the chain overview — that's where the cross-service panels live.

The full per-rule link table:

| Rule group                                   | Per-rule links                                                                                                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-pipeline` (AWS / GCP / Azure)          | Chain overview **+** the per-service dashboard for the dataset the rule queries (Airflow / Composer / Data Factory · Glue Data Quality / BigQuery / Synapse · EMR / Dataproc / Databricks · S3 / GCS / Blob) |
| `data-exfil-chain` (AWS / GCP / Azure)       | Threat-detector dashboard (GuardDuty / SCC / Defender), VPC flow / NSG, object-storage audit (CloudTrail+S3 / GCS+Audit / Blob); the **full-chain correlation** rule links only the chain overview           |
| `iam-privesc-chain` (AWS / GCP / Azure)      | The audit-log dashboard for that cloud (CloudTrail / Cloud Audit Logs / Activity Log + Entra ID); the Azure full-chain rule links **both** Entra ID and Activity Log because the rule joins the two          |
| `security-finding-chain` (AWS / GCP / Azure) | High-severity findings → threat-detector dashboard; SecOps / Sentinel / Security Hub findings → the corresponding aggregator dashboard; the multi-stage **chain-burst** rule links only the chain overview   |

Notes:

- **Per-rule overrides are first-class.** Rules in the same JSON file can (and do) link different dashboard sets — see, for example, AWS `cloudloadgen-aws-exfil-s3-mass-access` linking three dashboards while its sibling `cloudloadgen-aws-exfil-full-chain` links only the chain overview. Edit `relatedDashboards: ["<title>", …]` per rule in `installer/<cloud>-custom-rules/<file>.json`.
- The wizard skips a link when the user untoggled the matching dashboard during install — it never emits a broken reference. So a rule with three linked dashboards may surface anywhere from one to three on a partial install.
- The CLI installer and the asset exporter always emit the resolved IDs (they don't know the cluster's installed dashboards). Kibana silently shows nothing for unresolved IDs, so this is safe.
- Dashboard and runbook artifacts require Kibana **9.6 or newer** (Universal Alerting).

---

## Data streams and TSDS

Generators output data that targets Elasticsearch **data streams**:

- **Logs** → `logs-{vendor}.{service}-default` (e.g. `logs-aws.lambda_logs-default`, `logs-gcp.cloud_functions-default`)
- **Metrics** → `metrics-{vendor}.{service}-default` — uses **TSDS** (Time Series Data Stream) where appropriate for efficient storage and aggregation
- **Traces** → `traces-apm-default` — APM trace documents (including Chained Event traces) route here for Service Map visualisation

Ingest pipelines handle routing, parsing, and enrichment so documents land in the correct data stream automatically.

---

## Related documentation

- [installer/README.md](../installer/README.md) — CLI installers, credentials, pipeline groups
- [docs/development.md](./development.md) — Local dev, proxy, tests
- [README.md](../README.md) — Quick start, Docker, architecture overview
