# Cloud Loadgen for Elastic

A web UI that bulk-generates **realistic** AWS, Google Cloud, Microsoft Azure, and **Supporting Services** (Entra ID, M365, Managed AD, ServiceNow CMDB, **Rubrik**) observability data — logs, metrics, and traces — and ships it straight into Elasticsearch with the `_bulk` API. Documents follow **ECS** naming and use each provider's **native log/metric shapes** (CloudWatch, Cloud Logging, Azure Monitor), with **JSON `message` fields** that match what each service actually exports, so dashboards, ML jobs, and alerting rules behave the way they would with real cloud workloads.

> Use synthetic data for demos, training, and pilot builds. Don't ship to production-shared indices without explicit approval.

## Who is this for?

| Audience                            | Use it to…                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Elastic SEs / demo operators**    | Stand up a populated Observability or Security demo in minutes against any deployment type       |
| **Customers / external evaluators** | Try Elastic dashboards, ML, and detection rules with data that looks like your cloud workloads   |
| **Contributors / developers**       | Add new generators, integrations, or chained scenarios — every asset is JSON and CLI-installable |

## How it works

```mermaid
flowchart LR
    User([User]) --> UI[Web UI<br/>Wizard]
    UI -->|Start| C1[Connection &<br/>use-case]
    UI -->|Setup| C2[Install<br/>integrations]
    UI -->|Services| C3[Pick services]
    UI -->|Ship| C4[Generate &<br/>bulk index]
    C4 -->|/proxy/_bulk| Proxy[Bulk proxy<br/>proxy.cjs]
    C2 -->|Kibana / ES APIs| Es[(Elasticsearch<br/>+ Kibana)]
    Proxy -->|_bulk| Es
    Es --> Dash[Dashboards · ML jobs ·<br/>Alerting rules · APM Service Map]
```

A four-step wizard. **Start** picks the cloud vendor (AWS, GCP, Azure, or Supporting Services) and Elastic deployment, **Setup** installs Cloud Loadgen Integrations, **Services** chooses what to generate, **Ship** runs the bulk index. Credentials live in the browser session; the small Node proxy forwards `_bulk` so the API key never leaves the host.

The **ingestion source** you pick on **Start** (CloudWatch, S3, Firehose, API polling, OTel, and similar) drives a dynamic **`event.dataset`** per document — for example `aws.cloudwatch_logs`, `aws_logs.generic`, or `awsfirehose.logs` on AWS — so shipped data lands on the same data streams as the Fleet integration path you configured in **Setup**.

## Quick start

```bash
# Docker (recommended) — needs a full clone with installer/ present
./docker-up        # or: npm run docker:up
# → http://localhost:8765
```

For a manual `docker build`, local dev with the Vite + proxy combo, env vars, and contributor notes, see **[docs/development.md](docs/development.md)**.

## What it installs

Every Elastic asset is bundled **per service** as a **Cloud Loadgen Integration** and tagged with the `cloudloadgen` saved-object tag so you can filter, bulk-edit, or bulk-delete load-generator assets without touching production objects. Each service integration includes an ingest pipeline (TSDS for metrics), data stream templates, a Kibana ES|QL dashboard, ML anomaly jobs, and Kibana 9.6 Universal Alerting rules.

The wizard opens on the **Start** step, where you pick cloud vendor, deployment type, event type, and Elastic connection details. **Test Connection** also discovers your Kibana spaces, so you can install dashboards, rules, SLOs, workflows, and Agent Builder assets into a non-default space for multitenancy (ingest pipelines and ML jobs stay cluster-global). Subsequent steps install integrations (Setup), pick services, configure advanced data types, tune volume, and ship traffic.

![Start step of the wizard: cloud vendor, deployment type, serverless project type, event type, Elasticsearch + Kibana URL, API key, and ingestion source](docs/images/start-page.png)

Catalog size today:

| Vendor     | Services | Dashboards | ML jobs | Traces  | Alerting rules |
| ---------- | -------- | ---------- | ------- | ------- | -------------- |
| AWS        | 220      | 223        | 402     | 63      | 118            |
| GCP        | 137      | 135        | 182     | 64      | 62             |
| Azure      | 134      | 138        | 194     | 57      | 66             |
| Supporting | 11       | —          | —       | —       | —              |
| **Total**  | **502**  | **496**    | **778** | **184** | **246**        |

Counts are taken from the repo: services from `src/data/serviceGroups.ts` (and the GCP / Azure / Supporting equivalents), dashboards from `installer/*-custom-dashboards/*-dashboard.json`, ML jobs from objects in `installer/*-custom-ml-jobs/jobs/*.json`, rules from `installer/*-custom-rules/*.json`, traces from each cloud's trace service list. Azure lists `azure-openai-failure-spike` in two job files, so a full install dedupes to **777** ML jobs.

Trace generators produce APM transactions and spans for the Elastic **Service Map**; the remaining services emit logs and metrics only — matching real-world instrumentation patterns where not every cloud service is OTel-instrumented.

Behaviour, categories, post-install toggles, Serverless limits, dashboard fallback, and uninstall semantics are all in **[docs/SETUP-WIZARD-AND-UNINSTALL.md](docs/SETUP-WIZARD-AND-UNINSTALL.md)**. CLI equivalents for every Setup action live in **[installer/README.md](installer/README.md)**. Standalone JSON with copy-paste `curl` commands is generated into gitignored `assets/` by `npm run assets:export`.

## Beyond per-service generators

Cloud Loadgen for Elastic also produces multi-service **chained scenarios** with shared correlation IDs and audit attribution, and **CSPM/KSPM findings using 321 real CIS rule UUIDs**. The AWS Data & Analytics Pipeline chain adds **OpenLineage-based run lineage**: the `RunEvent`s Airflow on MWAA and Spark on EMR really emit, delivered over an Elastic Agent HTTP endpoint to `logs-aws.openlineage-default`, correlated to the raw S3 / EMR / Glue / Glue Data Quality (read from a Confluent Kafka topic) / Kafka Connect / Step Functions logs through their native ids, and surfaced in a run-lineage dashboard, per-run alert rules, ML jobs, and the enrichment workflow — see **[docs/chained-events/data-pipeline-lineage.md](docs/chained-events/data-pipeline-lineage.md)**. The **Supporting Services** vendor provides standalone generators for **Microsoft Entra ID**, **Microsoft 365** (unified audit), **Managed Active Directory**, **ServiceNow CMDB**, **O365 metrics** (active users, Teams, Outlook, OneDrive), and **Rubrik** (RSC webhooks, GraphQL-shaped events, CDM syslog) — cross-cloud services that are not specific to any single hyperscaler. A canonical alert-enrichment **Elastic Workflow** ties them together. Detail in **[docs/advanced-data-types.md](docs/advanced-data-types.md)**. Rubrik→Elastic PoC (Custom HTTP Endpoint / ES / file): **[docs/rubrik-poc.md](docs/rubrik-poc.md)** (`npm run rubrik:loadgen`).

The Setup wizard also installs **SLO definitions** (availability and data-pipeline SLIs per cloud) via the Kibana Observability SLO API, and optional **Agent Builder** tool definitions for AI-assisted investigation — including a dedicated **SOC Analyst** agent with 8 security-focused tools for investigating attack chains, querying CMDB context, triaging security alerts, and searching a **402-document knowledge base** of runbooks, investigation guides, and detection rule context. Agent Builder is available in the deployment by default and does not require a separate install toggle.

## AI SOC demo

Cloud Loadgen ships a complete AI SOC demo scenario built around **IAM privilege escalation**, with **20 Elastic Security detection rules** (6 IAM, 6 finding, 4 exfiltration, 4 DNS) that produce 50+ alerts for **Attack Discovery**, a **security alert enrichment workflow** that adds originating IP and hostname from **ServiceNow CMDB**, an **Agent Builder SOC Analyst** for conversational investigation, and a **402-document knowledge base** (`kb-cloudloadgen-soc`) of investigation runbooks, detection rule guides, and MITRE ATT&CK context that grounds the agent's responses in documented procedures. Full walkthrough in **[docs/SOC-DEMO-SETUP.md](docs/SOC-DEMO-SETUP.md)**.

Alerting rules ship in two tiers. Chained-scenario rules cover the multi-service chains, and per-service domain rules cover compute, database, networking, AI/ML, storage, messaging, DevOps, and security-ops — **246 Kibana 9.6 Universal Alerting rules** across AWS (118), GCP (62), and Azure (66). Chained-scenario rules link the chain overview plus per-service dashboards as dashboard artifacts, and each rule's investigation guide is attached as a runbook. The same guides live in [docs/runbooks/](docs/runbooks/). Notifications go through an action policy that matches the rule's routing tags, not through a rule action.

## ML training mode

The **Ship** page includes **ML training mode**, which automates _reset → baseline → wait → inject → freeze_ for clean, repeatable anomaly demos. See **[docs/ml-training-mode.md](docs/ml-training-mode.md)** for the full workflow.

## API key permissions

Two least-privilege key definitions live in `[installer/api-keys/](installer/api-keys/)`: **ship-only** (bulk index only) and **full-access** (ship plus install/uninstall of dashboards, ML jobs, rules, pipelines, and Fleet integrations). Both carry `metadata.tags: ["cloudloadgen"]`. Privilege breakdown and revocation guidance are in **[docs/api-key-permissions.md](docs/api-key-permissions.md)**.

## Sample data

Reference JSON for every AWS, GCP, and Azure generator lives under `samples/{aws,gcp,azure}/{logs,metrics,traces}/`. The directory is gitignored — regenerate locally with `npm run samples` and verify with `npm run samples:verify`. Supporting Services generators are not included in that export.

## Testing

| Command                                   | Purpose                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run test`                            | Vitest, then regenerate **all** sample JSON for every cloud and verify coverage |
| `npm run format` / `npm run format:check` | Prettier                                                                        |
| `npm run lint` / `npm run typecheck`      | ESLint and `tsc --noEmit`                                                       |
| `npm run build`                           | Production build                                                                |

CI runs format, lint, typecheck, test, and build on Node 20.

## Documentation

| Topic                                                                                 | Where                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local dev, proxy env vars, icons, contributor notes                                   | [docs/development.md](docs/development.md)                                                                                                                                                                                             |
| Setup wizard, `cloudloadgen` tag, Serverless behaviour, dashboard fallback            | [docs/SETUP-WIZARD-AND-UNINSTALL.md](docs/SETUP-WIZARD-AND-UNINSTALL.md)                                                                                                                                                               |
| Advanced data types: chained events, CSPM/KSPM, ServiceNow, alert-enrichment workflow | [docs/advanced-data-types.md](docs/advanced-data-types.md)                                                                                                                                                                             |
| Install / customise the alert-enrichment workflow (Cloud Hosted, Serverless, on-prem) | [docs/workflow-deployment.md](docs/workflow-deployment.md)                                                                                                                                                                             |
| ML training mode (reset → baseline → inject → freeze)                                 | [docs/ml-training-mode.md](docs/ml-training-mode.md)                                                                                                                                                                                   |
| API key privileges and revocation                                                     | [docs/api-key-permissions.md](docs/api-key-permissions.md)                                                                                                                                                                             |
| Per-scenario timing, correlation, and failure modes                                   | [docs/chained-events/](docs/chained-events/)                                                                                                                                                                                           |
| Investigation guides (per-rule runbooks for the chained-scenario alerts)              | [docs/runbooks/](docs/runbooks/)                                                                                                                                                                                                       |
| AWS CloudWatch routing, Glue/SageMaker walkthrough, OTel traces                       | [docs/CLOUDWATCH-TO-INDEX-ROUTING.md](docs/CLOUDWATCH-TO-INDEX-ROUTING.md), [docs/GUIDE-CLOUDWATCH-GLUE-SAGEMAKER-ELASTIC.md](docs/GUIDE-CLOUDWATCH-GLUE-SAGEMAKER-ELASTIC.md), [docs/otel-traces-setup.md](docs/otel-traces-setup.md) |
| CLI installers (per-service bundles, individual asset installers, alert rules)        | [installer/README.md](installer/README.md)                                                                                                                                                                                             |
| Per-service loadgen integration packs (pipeline + dashboard + ML per service)         | `npm run setup:aws-loadgen-packs` / `setup:gcp-loadgen-packs` / `setup:azure-loadgen-packs`                                                                                                                                            |
| GCP ingest pipeline reference                                                         | [docs/GCP-INGEST-PIPELINE-REFERENCE.md](docs/GCP-INGEST-PIPELINE-REFERENCE.md)                                                                                                                                                         |
| Azure ingest pipeline reference                                                       | [docs/AZURE-INGEST-PIPELINE-REFERENCE.md](docs/AZURE-INGEST-PIPELINE-REFERENCE.md)                                                                                                                                                     |
| Standalone JSON assets with copy-pasteable `curl` commands                            | `npm run assets:export` (writes gitignored `assets/`)                                                                                                                                                                                  |

Full docs index: **[docs/README.md](docs/README.md)**.

## License and contributors

See the repository license file (if present) and [CONTRIBUTORS.md](CONTRIBUTORS.md).
