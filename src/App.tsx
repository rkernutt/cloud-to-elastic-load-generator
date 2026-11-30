import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import { EuiCallOut } from "@elastic/eui";
import { rand, stripNulls } from "./helpers";
import { enrichForCloud } from "./helpers/enrichGcpAzure";
import { serviceIdsInGroup } from "./data/serviceGroups";
import {
  FINDINGS_GROUP_ID,
  findingsServiceIdSet,
  buildWizardStepIds,
  WIZARD_STEP_TITLE,
} from "./wizard/wizardFlow";
import type { CloudAppConfig, CloudId } from "./cloud/types";
import {
  unifiedVendorCard,
  UNIFIED_HEADER_CLOUD_MARK_SRC,
  UNIFIED_HEADER_WORDMARK_SRC,
} from "./cloud/unifiedVendorMeta";
import { validateElasticUrl, validateApiKey, validateIndexPrefix } from "./utils/validation";
import { useConnectionValidation } from "./hooks/useConnectionValidation";
import { useScheduleLoop } from "./hooks/useScheduleLoop";
import {
  useMLTrainingLoop,
  ML_TRAINING_DEFAULTS,
  type MLTrainingConfig,
} from "./hooks/useMLTrainingLoop";
import {
  DEFAULT_SCHEDULE_ENABLED,
  loadAndScrubSavedConfig,
  toPersistedStorageObject,
} from "./utils/persistedConfig";
import { proxyCall } from "./setup/setupProxy";
import { isOtelPipelineSource } from "./helpers/otelPipeline";
import {
  analyzeIngestionConflicts,
  clampGlobalIngestionOverride,
  type IngestionClampGcpAzureCtx,
} from "./helpers/ingestionCompatibility";
import { AppLayout } from "./components/AppLayout";
import { WizardFooter } from "./components/WizardFooter";
import { runShipWorkload } from "./ship/runShipWorkload";
import type { LooseDoc } from "./ship/types";
import {
  loadActivityLog,
  saveActivityLog,
  MAX_ACTIVITY_LOG_ENTRIES,
} from "./utils/sessionActivityLog";

const LandingPage = lazy(() =>
  import("./pages/LandingPage").then((m) => ({ default: m.LandingPage }))
);
const ShipPage = lazy(() => import("./pages/ShipPage").then((m) => ({ default: m.ShipPage })));
const ConnectionPage = lazy(() =>
  import("./pages/ConnectionPage").then((m) => ({ default: m.ConnectionPage }))
);
const ServicesPage = lazy(() =>
  import("./pages/ServicesPage").then((m) => ({ default: m.ServicesPage }))
);
const ConfigPage = lazy(() =>
  import("./pages/ConfigPage").then((m) => ({ default: m.ConfigPage }))
);
const AnomaliesPage = lazy(() =>
  import("./pages/AnomaliesPage").then((m) => ({ default: m.AnomaliesPage }))
);
const ActivityPage = lazy(() =>
  import("./pages/ActivityPage").then((m) => ({ default: m.ActivityPage }))
);
const SetupPage = lazy(() =>
  import("./pages/SetupPageLoader").then((m) => ({ default: m.SetupPageLoader }))
);

type LogEntry = { id: number; msg: string; type: string; ts: string; at?: string };
type ShipStatus = "running" | "done" | "aborted" | null;
type ShipProgressPhase = "main" | "injection";
type ShipProgress = { sent: number; total: number; errors: number; phase: ShipProgressPhase };

const WIZARD_PAGE_IDS = new Set([
  "welcome",
  "connection",
  "setup",
  "services",
  "security",
  "config",
  "anomalies",
  "ship",
  "log",
]);

/** Unified multi-cloud UI: one session key so switching vendor does not remount to Welcome. */
const UNIFIED_WIZARD_PAGE_LS_PREFIX = "unifiedElasticLoadGen";

function readStoredWizardPage(persistenceKey: string, legacyLsKey?: string): string {
  try {
    const raw = sessionStorage.getItem(`${persistenceKey}:activeWizardPage`);
    if (raw && WIZARD_PAGE_IDS.has(raw)) return raw;
    if (legacyLsKey) {
      const leg = sessionStorage.getItem(`${legacyLsKey}:activeWizardPage`);
      if (leg && WIZARD_PAGE_IDS.has(leg)) {
        sessionStorage.setItem(`${persistenceKey}:activeWizardPage`, leg);
        return leg;
      }
    }
  } catch {
    /* ignore */
  }
  return "welcome";
}

export function LoadGeneratorApp({
  config,
  unifiedMode,
}: {
  config: CloudAppConfig;
  /** Multi-cloud UI: neutral header + vendor choice on the Start step */
  unifiedMode?: { cloudVendor: CloudId; onCloudVendorChange: (id: CloudId) => void };
}) {
  const LS_KEY = config.lsKey;
  const savedConfig = loadAndScrubSavedConfig(LS_KEY);

  useEffect(() => {
    document.title = unifiedMode ? "Cloud Loadgen for Elastic" : config.htmlTitle;
  }, [config.htmlTitle, unifiedMode]);

  const [selectedServices, setSelectedServices] = useState(config.defaultSelectedLogServices);
  const [selectedTraceServices, setSelectedTraceServices] = useState(
    config.defaultSelectedTraceServices
  );
  const [logsPerService, setLogsPerService] = useState(savedConfig.logsPerService ?? 500);
  const [tracesPerService, setTracesPerService] = useState(savedConfig.tracesPerService ?? 100);
  const [errorRate, setErrorRate] = useState(savedConfig.errorRate ?? 0.05);
  const [batchSize, setBatchSize] = useState(savedConfig.batchSize ?? 100);
  const [deploymentType, setDeploymentType] = useState<
    "self-managed" | "cloud-hosted" | "serverless"
  >(() => {
    if (unifiedMode) return "serverless";
    const d = savedConfig.deploymentType as
      | "self-managed"
      | "cloud-hosted"
      | "serverless"
      | undefined;
    return d ?? "serverless";
  });
  const [serverlessProjectType, setServerlessProjectType] = useState<
    "observability" | "security" | "elasticsearch"
  >(
    () =>
      (savedConfig.serverlessProjectType as
        | "observability"
        | "security"
        | "elasticsearch"
        | undefined) ?? "observability"
  );
  const [elasticUrl, setElasticUrl] = useState("");
  const [kibanaUrl, setKibanaUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  // Real OTLP wire mode for traces: ship OTLP/HTTP JSON to <apmEndpointUrl>/v1/traces
  // instead of ES-bulk-indexing APM docs. Endpoint is session-only (like URLs); the
  // toggle is a persisted preference.
  const [apmEndpointUrl, setApmEndpointUrl] = useState("");
  const [otlpWireMode, setOtlpWireMode] = useState(savedConfig.otlpWireMode ?? false);
  const [kibanaSpaceId, setKibanaSpaceId] = useState(savedConfig.kibanaSpaceId ?? "default");
  const [setupHasInstalled, setSetupHasInstalled] = useState(false);
  const [logsIndexPrefix, setLogsIndexPrefix] = useState(
    savedConfig.logsIndexPrefix ?? config.defaultLogsIndexPrefix
  );
  const [metricsIndexPrefix, setMetricsIndexPrefix] = useState(
    savedConfig.metricsIndexPrefix ?? config.defaultMetricsIndexPrefix
  );
  const [eventType, setEventType] = useState<"logs" | "metrics" | "traces">(() =>
    unifiedMode
      ? "logs"
      : ((savedConfig.eventType as "logs" | "metrics" | "traces" | undefined) ?? "logs")
  );
  const [ingestionSource, setIngestionSource] = useState(() =>
    unifiedMode ? "default" : (savedConfig.ingestionSource ?? "default")
  );
  const [batchDelayMs, setBatchDelayMs] = useState(savedConfig.batchDelayMs ?? 20);
  const [injectAnomalies, setInjectAnomalies] = useState(savedConfig.injectAnomalies ?? false);
  const [pipelineOrchestration, setPipelineOrchestration] =
    useState<import("./aws/generators/dataPipelineChain").PipelineOrchestrationPreference>("all");
  const [scheduleEnabled, setScheduleEnabled] = useState(DEFAULT_SCHEDULE_ENABLED);
  const [scheduleTotalRuns, setScheduleTotalRuns] = useState(savedConfig.scheduleTotalRuns ?? 12);
  const [scheduleIntervalMin, setScheduleIntervalMin] = useState(
    savedConfig.scheduleIntervalMin ?? 15
  );
  const [dryRun, setDryRun] = useState(false);
  const [ingestionResetNotice, setIngestionResetNotice] = useState<string | null>(null);

  const isTracesMode = eventType === "traces";
  /** Traces ship via OTLP; honor OTel pipeline override when user selected one. */
  const traceIngestionSource = useMemo(() => {
    if (ingestionSource !== "default" && isOtelPipelineSource(ingestionSource)) {
      return ingestionSource;
    }
    return "otel";
  }, [ingestionSource]);
  const includeSecurityPatterns =
    !isTracesMode && eventType === "logs" && config.id !== "supporting";
  const wizardStepIds = useMemo(
    () => buildWizardStepIds(includeSecurityPatterns),
    [includeSecurityPatterns]
  );
  const wizardStepsDisplay = useMemo(
    () => wizardStepIds.map((id) => ({ id, title: WIZARD_STEP_TITLE[id] ?? id })),
    [wizardStepIds]
  );
  const findingsIds = useMemo(
    () => findingsServiceIdSet(config.serviceGroups),
    [config.serviceGroups]
  );
  const indexPrefix = eventType === "metrics" ? metricsIndexPrefix : logsIndexPrefix;
  const setIndexPrefix = eventType === "metrics" ? setMetricsIndexPrefix : setLogsIndexPrefix;

  // Auto-derive Kibana URL from ES URL for cloud deployments (.es. → .kb.)
  const effectiveKibanaUrl =
    kibanaUrl ||
    (deploymentType !== "self-managed" && elasticUrl.includes(".es.")
      ? elasticUrl.replace(".es.", ".kb.")
      : "");

  const {
    validationErrors,
    setValidationErrors,
    connectionStatus,
    connectionMsg,
    isServerless,
    spaces: discoveredSpaces,
    spacesMsg,
    runConnectionValidation,
    handleTestConnection,
  } = useConnectionValidation(elasticUrl, apiKey, indexPrefix, effectiveKibanaUrl);

  // If the discovered space list no longer contains the persisted selection
  // (e.g. switching clusters), fall back to the always-present default space.
  useEffect(() => {
    if (!discoveredSpaces.some((s) => s.id === kibanaSpaceId)) {
      setKibanaSpaceId("default");
    }
  }, [discoveredSpaces, kibanaSpaceId]);

  const connectionStepComplete = useMemo(() => {
    const urlOk = validateElasticUrl(elasticUrl).valid;
    const keyOk = validateApiKey(apiKey).valid;
    const prefixOk = isTracesMode || validateIndexPrefix(indexPrefix).valid;
    return urlOk && keyOk && prefixOk && connectionStatus === "ok";
  }, [elasticUrl, apiKey, indexPrefix, isTracesMode, connectionStatus]);

  /** Must be declared before `log` state initializer (restores seq from activity log). */
  const logSeqRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<ShipStatus>(null);
  const [progress, setProgress] = useState<ShipProgress>({
    sent: 0,
    total: 0,
    errors: 0,
    phase: "main",
  });
  const [log, setLog] = useState<LogEntry[]>(() => {
    const s = loadActivityLog(`${LS_KEY}:activityLog`);
    if (!s?.entries?.length) return [];
    logSeqRef.current = Math.max(...s.entries.map((e) => e.id)) + 1;
    return s.entries.map((e) => ({
      id: e.id,
      msg: e.msg,
      type: e.type,
      ts: e.ts,
      at: e.at,
    }));
  });
  const [preview, setPreview] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const wizardPagePersistenceKey = unifiedMode ? UNIFIED_WIZARD_PAGE_LS_PREFIX : LS_KEY;
  const [activePage, setActivePageState] = useState(() =>
    readStoredWizardPage(wizardPagePersistenceKey, unifiedMode ? LS_KEY : undefined)
  );
  const serviceGroupsForLogsWizard = useMemo(() => {
    if (isTracesMode || eventType !== "logs" || !includeSecurityPatterns) {
      return config.serviceGroups;
    }
    if (activePage === "security") {
      return config.serviceGroups.filter((g) => g.id === FINDINGS_GROUP_ID);
    }
    return config.serviceGroups.filter((g) => g.id !== FINDINGS_GROUP_ID);
  }, [config.serviceGroups, activePage, isTracesMode, eventType, includeSecurityPatterns]);

  const chainedEventsServerlessCallout: ReactNode = useMemo(() => {
    const pt = serverlessProjectType;
    return (
      <EuiCallOut
        title={`Serverless ${pt.charAt(0).toUpperCase() + pt.slice(1)} project`}
        color={pt === "security" ? "success" : "warning"}
        iconType="iInCircle"
        size="s"
      >
        <p style={{ margin: 0 }}>
          {pt === "security" && (
            <>
              All advanced data types are fully supported. Security Finding, IAM Privilege
              Escalation, and Data Exfiltration chains align with Security project features (SIEM,
              detection engine). Data Pipeline chains and ServiceNow CMDB also work for operational
              visibility.
            </>
          )}
          {pt === "observability" && (
            <>
              Data Pipeline chains are ideal for Observability projects. Security-focused chains
              (Security Finding, IAM PrivEsc, Data Exfiltration) can ship data, but detection and
              SIEM features are only available on Security projects.
            </>
          )}
          {pt === "elasticsearch" && (
            <>
              All advanced data type data can be shipped and indexed. However, SIEM detection and
              observability-specific features require a Security or Observability project
              respectively.
            </>
          )}
        </p>
      </EuiCallOut>
    );
  }, [serverlessProjectType]);

  const navigateToPage = useCallback(
    (page: string) => {
      setActivePageState(page);
      try {
        sessionStorage.setItem(`${wizardPagePersistenceKey}:activeWizardPage`, page);
      } catch {
        /* ignore quota / private mode */
      }
    },
    [wizardPagePersistenceKey]
  );

  useEffect(() => {
    if (includeSecurityPatterns || activePage !== "security") return;
    navigateToPage("config");
  }, [includeSecurityPatterns, activePage, navigateToPage]);

  const abortRef = useRef(false);
  /** Tracks cloud config so we can reset vendor-specific state without remounting (unified mode). */
  const prevCloudIdRef = useRef<CloudId | undefined>(undefined);

  // traceServiceGroups moved to ServicesPage

  // When vendor/config changes in unified mode, keep navigation (e.g. Stay on Start) but reload cloud defaults.
  useEffect(() => {
    if (prevCloudIdRef.current === undefined) {
      prevCloudIdRef.current = config.id;
      return;
    }
    if (prevCloudIdRef.current === config.id) return;
    prevCloudIdRef.current = config.id;

    const sc = loadAndScrubSavedConfig(config.lsKey);
    setSelectedServices(config.defaultSelectedLogServices);
    setSelectedTraceServices(config.defaultSelectedTraceServices);
    setLogsIndexPrefix(sc.logsIndexPrefix ?? config.defaultLogsIndexPrefix);
    setMetricsIndexPrefix(sc.metricsIndexPrefix ?? config.defaultMetricsIndexPrefix);
    setSetupHasInstalled(false);
    setCollapsedGroups({});
    setStatus(null);
    setProgress({ sent: 0, total: 0, errors: 0, phase: "main" });
    setPreview(null);
    setIngestionResetNotice(null);
    if (unifiedMode) {
      setEventType("logs");
      setIngestionSource("default");
    }
    const actKey = `${config.lsKey}:activityLog`;
    const act = loadActivityLog(actKey);
    if (act?.entries?.length) {
      logSeqRef.current = Math.max(...act.entries.map((e) => e.id)) + 1;
      setLog(
        act.entries.map((e) => ({
          id: e.id,
          msg: e.msg,
          type: e.type,
          ts: e.ts,
          at: e.at,
        }))
      );
    } else {
      logSeqRef.current = 0;
      setLog([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when `config.id` changes; read latest `config` / `unifiedMode` from closure
  }, [config.id]);

  // ─── Persist config to localStorage (allowlisted keys only — no URL/API key) ─
  useEffect(() => {
    try {
      localStorage.setItem(
        LS_KEY,
        JSON.stringify(
          toPersistedStorageObject({
            logsIndexPrefix,
            metricsIndexPrefix,
            logsPerService,
            tracesPerService,
            errorRate,
            batchSize,
            batchDelayMs,
            ingestionSource,
            eventType,
            injectAnomalies,
            scheduleEnabled,
            scheduleTotalRuns,
            scheduleIntervalMin,
            deploymentType,
            serverlessProjectType,
            kibanaSpaceId,
            otlpWireMode,
          })
        )
      );
    } catch (e) {
      if (import.meta.env.DEV) console.warn("[LS] Failed to save config:", e);
    }
  }, [
    LS_KEY,
    logsIndexPrefix,
    metricsIndexPrefix,
    logsPerService,
    tracesPerService,
    errorRate,
    batchSize,
    batchDelayMs,
    ingestionSource,
    eventType,
    injectAnomalies,
    scheduleEnabled,
    scheduleTotalRuns,
    scheduleIntervalMin,
    deploymentType,
    serverlessProjectType,
    kibanaSpaceId,
    otlpWireMode,
  ]);

  const clearSavedConfig = () => {
    try {
      localStorage.removeItem(LS_KEY);
    } catch {
      /* ignore */
    }
    setLogsPerService(500);
    setTracesPerService(100);
    setErrorRate(0.05);
    setBatchSize(100);
    setLogsIndexPrefix(config.defaultLogsIndexPrefix);
    setMetricsIndexPrefix(config.defaultMetricsIndexPrefix);
    setEventType("logs");
    setIngestionSource("default");
    setBatchDelayMs(20);
    setInjectAnomalies(false);
    setScheduleEnabled(DEFAULT_SCHEDULE_ENABLED);
    setScheduleTotalRuns(12);
    setScheduleIntervalMin(15);
    setDeploymentType("serverless");
    setServerlessProjectType("observability");
    setOtlpWireMode(false);
    setApmEndpointUrl("");
  };

  // toggleTraceService, selectAllTraces, selectNoneTraces moved to ServicesPage inline handlers

  const addLog = useCallback(
    (msg: string, type = "info") => {
      const key = `${LS_KEY}:activityLog`;
      setLog((prev) => {
        const id = logSeqRef.current++;
        const ts = new Date().toLocaleTimeString();
        const at = new Date().toISOString();
        return [...prev.slice(-(MAX_ACTIVITY_LOG_ENTRIES - 1)), { id, msg, type, ts, at }];
      });
      if (saveTimerRef.current === null) {
        saveTimerRef.current = setTimeout(() => {
          saveTimerRef.current = null;
          setLog((latest) => {
            saveActivityLog(key, {
              v: 1,
              entries: latest.slice(-MAX_ACTIVITY_LOG_ENTRIES).map((e) => ({
                id: e.id,
                msg: e.msg,
                type: e.type,
                ts: e.ts,
                at: e.at ?? new Date().toISOString(),
              })),
            });
            return latest;
          });
        }, 500);
      }
    },
    [LS_KEY]
  );

  const downloadLog = () => {
    const lines = log
      .map((e) => `[${e.ts}] [${e.type.toUpperCase().padEnd(5)}] ${e.msg}`)
      .join("\n");
    const blob = new Blob([lines], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `load-generator-log-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleEventTypeChange = (val: string) => {
    if (val !== "logs" && val !== "metrics" && val !== "traces") return;
    setEventType(val);
    if (val === "metrics") {
      setSelectedServices((prev) => prev.filter((id) => config.metricsSupportedServiceIds.has(id)));
    }
  };

  const handleServerlessProjectTypeChange = (
    val: "observability" | "security" | "elasticsearch"
  ) => {
    setServerlessProjectType(val);
    if (val === "security" && eventType !== "logs") {
      setEventType("logs");
    } else if (val === "observability" && eventType === "traces") {
      // traces stay — all three event types are natural for Observability
    } else if (val === "elasticsearch" && eventType === "traces") {
      setEventType("logs");
    }
  };

  const exportConfig = () => {
    const config = {
      selectedServices,
      selectedTraceServices,
      logsPerService,
      tracesPerService,
      errorRate,
      batchSize,
      batchDelayMs,
      logsIndexPrefix,
      metricsIndexPrefix,
      eventType,
      ingestionSource,
      injectAnomalies,
      scheduleEnabled,
      scheduleTotalRuns,
      scheduleIntervalMin,
    };
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `load-generator-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    addLog("Config exported", "ok");
  };

  const importConfig = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const config = JSON.parse(text);
        if (config.selectedServices) setSelectedServices(config.selectedServices);
        if (config.selectedTraceServices) setSelectedTraceServices(config.selectedTraceServices);
        if (config.logsPerService != null) setLogsPerService(config.logsPerService);
        if (config.tracesPerService != null) setTracesPerService(config.tracesPerService);
        if (config.errorRate != null) setErrorRate(config.errorRate);
        if (config.batchSize != null) setBatchSize(config.batchSize);
        if (config.batchDelayMs != null) setBatchDelayMs(config.batchDelayMs);
        if (config.logsIndexPrefix) setLogsIndexPrefix(config.logsIndexPrefix);
        if (config.metricsIndexPrefix) setMetricsIndexPrefix(config.metricsIndexPrefix);
        if (
          config.eventType === "logs" ||
          config.eventType === "metrics" ||
          config.eventType === "traces"
        ) {
          setEventType(config.eventType);
        }
        if (config.ingestionSource) setIngestionSource(config.ingestionSource);
        if (config.injectAnomalies != null) setInjectAnomalies(config.injectAnomalies);
        if (typeof config.scheduleEnabled === "boolean") {
          setScheduleEnabled(config.scheduleEnabled);
        } else {
          setScheduleEnabled(DEFAULT_SCHEDULE_ENABLED);
        }
        if (config.scheduleTotalRuns != null) setScheduleTotalRuns(config.scheduleTotalRuns);
        if (config.scheduleIntervalMin != null) setScheduleIntervalMin(config.scheduleIntervalMin);
        addLog(`Config imported from ${file.name}`, "ok");
      } catch {
        addLog("Failed to import config — invalid JSON", "error");
      }
    };
    input.click();
  };

  // Service selection helpers — used by ServicesPage via inline props

  const ingestionClampCtx = useMemo<IngestionClampGcpAzureCtx | null>(() => {
    if (config.enrichContext.kind !== "gcp-azure") return null;
    const c = config.enrichContext.ctx;
    return {
      serviceIngestionDefaults: c.serviceIngestionDefaults,
      defaultIngestion: c.defaultIngestion,
      ingestionUiFallback: c.ingestionUiFallback,
    };
  }, [config.enrichContext]);

  const getEffectiveSource = useCallback(
    (svcId: string) =>
      clampGlobalIngestionOverride(
        config.id,
        svcId,
        svcId,
        ingestionSource === "default" ? undefined : ingestionSource,
        config.id === "aws" ? null : ingestionClampCtx
      ).source,
    [config.id, ingestionClampCtx, ingestionSource]
  );

  const getIngestionClampDetail = useCallback(
    (svcId: string) =>
      clampGlobalIngestionOverride(
        config.id,
        svcId,
        svcId,
        ingestionSource === "default" ? undefined : ingestionSource,
        config.id === "aws" ? null : ingestionClampCtx
      ),
    [config.id, ingestionClampCtx, ingestionSource]
  );

  /** Reset impossible global overrides (e.g. Entra + AKS) before generate/ship. */
  useEffect(() => {
    if (ingestionSource === "default" || isTracesMode) {
      return;
    }
    const selected = selectedServices;
    const { hasConflict, incompatibleServiceIds } = analyzeIngestionConflicts(
      config.id,
      ingestionSource,
      selected,
      config.id === "aws" ? null : ingestionClampCtx
    );
    if (!hasConflict) return;
    const label = config.ingestionMeta[ingestionSource]?.label ?? ingestionSource;
    setIngestionResetNotice(
      `Ingestion override "${label}" does not apply to: ${incompatibleServiceIds.join(", ")}. Reset to Default.`
    );
    setIngestionSource("default");
  }, [ingestionSource, selectedServices, isTracesMode, config, ingestionClampCtx]);

  const ingestionOverrideCompatibleHint = useMemo(() => {
    if (ingestionSource === "default" || isTracesMode) return null;
    const { hasConflict } = analyzeIngestionConflicts(
      config.id,
      ingestionSource,
      selectedServices,
      config.id === "aws" ? null : ingestionClampCtx
    );
    if (hasConflict) return null;
    const label = config.ingestionMeta[ingestionSource]?.label ?? ingestionSource;
    return `Override "${label}" is compatible with all ${selectedServices.length} selected service(s).`;
  }, [ingestionSource, isTracesMode, selectedServices, config, ingestionClampCtx]);

  useEffect(() => {
    if (!ingestionResetNotice) return;
    const t = setTimeout(() => setIngestionResetNotice(null), 12000);
    return () => clearTimeout(t);
  }, [ingestionResetNotice]);

  const enrichDoc = useCallback(
    (doc: LooseDoc, svc: string, source: string, evType: string): LooseDoc =>
      enrichForCloud(
        doc,
        {
          serviceId: svc,
          ingestionSource: source,
          eventType: evType as "logs" | "metrics" | "traces",
        },
        config.enrichContext
      ),
    [config.enrichContext]
  );

  const generatePreview = async () => {
    if (isTracesMode) {
      if (!selectedTraceServices.length) return;
      const svc = rand(selectedTraceServices);
      const TRACE_GENERATORS = await config.loadTraceGenerators();
      const traceDocs = TRACE_GENERATORS[svc](new Date().toISOString(), errorRate);
      setPreview(
        JSON.stringify(
          enrichDoc(stripNulls(traceDocs[0]) as LooseDoc, svc, traceIngestionSource, "traces"),
          null,
          2
        )
      );
    } else {
      if (!selectedServices.length) return;
      const svc = rand(selectedServices);
      if (eventType === "metrics") {
        const METRICS_GENERATORS = await config.loadMetricsGenerators();
        if (METRICS_GENERATORS[svc]) {
          const raw = METRICS_GENERATORS[svc](new Date().toISOString(), errorRate);
          const first = Array.isArray(raw) ? raw[0] : raw;
          setPreview(
            JSON.stringify(
              enrichDoc(stripNulls(first) as LooseDoc, svc, getEffectiveSource(svc), "metrics"),
              null,
              2
            )
          );
          return;
        }
      }
      const GENERATORS = await config.loadLogGenerators();
      const result = GENERATORS[svc](new Date().toISOString(), errorRate);
      if (Array.isArray(result)) {
        const row = stripNulls(result[0]) as LooseDoc;
        const { __dataset: _omitDataset, ...cleanDoc } = row;
        setPreview(JSON.stringify(cleanDoc, null, 2));
      } else {
        setPreview(
          JSON.stringify(
            stripNulls(enrichDoc(result as LooseDoc, svc, getEffectiveSource(svc), eventType)),
            null,
            2
          )
        );
      }
    }
  };

  const ship = useCallback(async () => {
    // Apply pipeline orchestration preference before shipping
    const { setPipelineOrchestration: setOrch } =
      await import("./aws/generators/dataPipelineChain");
    setOrch(pipelineOrchestration);

    await runShipWorkload({
      config,
      isTracesMode,
      selectedServices,
      selectedTraceServices,
      tracesPerService,
      logsPerService,
      errorRate,
      batchSize,
      batchDelayMs,
      elasticUrl,
      apiKey,
      indexPrefix,
      eventType,
      traceIngestionSource,
      otlpWireMode,
      apmEndpointUrl,
      dryRun,
      injectAnomalies,
      enrichDoc,
      getEffectiveSource,
      getIngestionClampDetail,
      runConnectionValidation,
      abortRef,
      addLog,
      setStatus,
      setLog,
      setProgress,
    });
  }, [
    selectedServices,
    selectedTraceServices,
    logsPerService,
    tracesPerService,
    errorRate,
    batchSize,
    batchDelayMs,
    elasticUrl,
    apiKey,
    indexPrefix,
    enrichDoc,
    getEffectiveSource,
    getIngestionClampDetail,
    eventType,
    isTracesMode,
    traceIngestionSource,
    otlpWireMode,
    apmEndpointUrl,
    runConnectionValidation,
    injectAnomalies,
    pipelineOrchestration,
    dryRun,
    config,
    addLog,
  ]);

  const {
    scheduleActive,
    scheduleCurrentRun,
    scheduleRunsCompleted,
    nextRunAt,
    countdown,
    scheduleResumeNotice,
    startSchedule,
    scheduleLoopRef,
  } = useScheduleLoop(LS_KEY, scheduleTotalRuns, scheduleIntervalMin, ship, abortRef);

  const shipWithOverride = useCallback(
    async (inject: boolean) => {
      const { setPipelineOrchestration: setOrch } =
        await import("./aws/generators/dataPipelineChain");
      setOrch(pipelineOrchestration);

      await runShipWorkload({
        config,
        isTracesMode,
        selectedServices,
        selectedTraceServices,
        tracesPerService,
        logsPerService,
        errorRate,
        batchSize,
        batchDelayMs,
        elasticUrl,
        apiKey,
        indexPrefix,
        eventType,
        traceIngestionSource,
        otlpWireMode,
        apmEndpointUrl,
        dryRun,
        injectAnomalies: inject,
        enrichDoc,
        getEffectiveSource,
        getIngestionClampDetail,
        runConnectionValidation,
        abortRef,
        addLog,
        setStatus,
        setLog,
        setProgress,
      });
    },
    [
      selectedServices,
      selectedTraceServices,
      logsPerService,
      tracesPerService,
      errorRate,
      batchSize,
      batchDelayMs,
      elasticUrl,
      apiKey,
      indexPrefix,
      enrichDoc,
      getEffectiveSource,
      getIngestionClampDetail,
      eventType,
      isTracesMode,
      traceIngestionSource,
      otlpWireMode,
      apmEndpointUrl,
      runConnectionValidation,
      dryRun,
      config,
      addLog,
      pipelineOrchestration,
    ]
  );

  const [mlTrainingConfig, setMLTrainingConfig] = useState<MLTrainingConfig>(ML_TRAINING_DEFAULTS);

  const mlProxy = useCallback(
    (path: string, method: "GET" | "POST" = "POST", body?: Record<string, unknown>) =>
      proxyCall({ baseUrl: elasticUrl, apiKey, path, method, ...(body != null ? { body } : {}) }),
    [elasticUrl, apiKey]
  );

  const isLoadgenFeed = (feedId: string) =>
    feedId.startsWith("datafeed-aws-") ||
    feedId.startsWith("datafeed-gcp-") ||
    feedId.startsWith("datafeed-azure-");

  const resetMlJobs = useCallback(async () => {
    if (!elasticUrl || !apiKey) return;
    addLog("Resetting ML jobs to clear stale model state…");
    try {
      const res = await mlProxy("/_ml/datafeeds/_stats", "GET");
      type FeedStat = { datafeed_id: string; state: string };
      const feeds = (res as { datafeeds?: FeedStat[] }).datafeeds ?? [];
      const loadgen = feeds.filter((f) => isLoadgenFeed(f.datafeed_id));
      const BATCH = 8;

      // Start datafeeds from "now" so they don't re-process old historical data
      // (which may contain previous injection spikes that would corrupt the baseline).
      const startFrom = new Date().toISOString();

      const stopAndReset = async (f: FeedStat) => {
        const id = encodeURIComponent(f.datafeed_id);
        const jobId = f.datafeed_id.replace("datafeed-", "");
        const encJob = encodeURIComponent(jobId);
        try {
          if (f.state === "started")
            await mlProxy(`/_ml/datafeeds/${id}/_stop`, "POST", { force: true });
        } catch {
          /* ok */
        }
        try {
          await mlProxy(`/_ml/anomaly_detectors/${encJob}/_close`, "POST", { force: true });
        } catch {
          /* ok */
        }
        try {
          await mlProxy(`/_ml/anomaly_detectors/${encJob}/_reset`, "POST", {});
        } catch {
          /* ok */
        }
        try {
          await mlProxy(`/_ml/anomaly_detectors/${encJob}/_open`, "POST", {});
        } catch {
          /* ok */
        }
        try {
          await mlProxy(`/_ml/datafeeds/${id}/_start`, "POST", { start: startFrom });
        } catch {
          /* ok */
        }
      };

      for (let i = 0; i < loadgen.length; i += BATCH) {
        await Promise.all(loadgen.slice(i, i + BATCH).map(stopAndReset));
      }
      addLog(`  ✓ Reset & restarted ${loadgen.length} ML job(s)`);
    } catch (e) {
      addLog(`  ⚠ ML job reset failed: ${e}`, "warn");
    }
  }, [elasticUrl, apiKey, addLog, mlProxy]);

  const stopAndCloseMlJobs = useCallback(async () => {
    if (!elasticUrl || !apiKey) return;
    try {
      const res = await mlProxy("/_ml/datafeeds/_stats", "GET");
      const feeds = (res as { datafeeds?: { datafeed_id: string; state: string }[] }).datafeeds;
      if (!feeds) return;
      const loadgenFeeds = feeds.filter((f) => isLoadgenFeed(f.datafeed_id));
      const started = loadgenFeeds.filter((f) => f.state === "started");

      addLog(`Freezing ${loadgenFeeds.length} ML job(s) to preserve anomaly scores…`);

      // 1. Stop datafeeds so no new data is sent to jobs
      let stopped = 0;
      for (const f of started) {
        try {
          await mlProxy(`/_ml/datafeeds/${encodeURIComponent(f.datafeed_id)}/_stop`, "POST", {});
          stopped++;
        } catch {
          /* best-effort */
        }
      }

      // 2. Flush each job with advance_time to force open buckets to produce results.
      //    Without this, the 15m bucket containing the anomaly injection data may not
      //    have closed yet and no anomaly scores would be written.
      const advanceTime = new Date(Date.now() + 60 * 1000).toISOString();
      let flushed = 0;
      for (const f of loadgenFeeds) {
        const jobId = f.datafeed_id.replace("datafeed-", "");
        try {
          await mlProxy(`/_ml/anomaly_detectors/${encodeURIComponent(jobId)}/_flush`, "POST", {
            advance_time: advanceTime,
          });
          flushed++;
        } catch {
          /* best-effort — flush may fail on already-closed jobs */
        }
      }

      // 3. Close jobs to freeze model state
      let closed = 0;
      for (const f of loadgenFeeds) {
        const jobId = f.datafeed_id.replace("datafeed-", "");
        try {
          await mlProxy(`/_ml/anomaly_detectors/${encodeURIComponent(jobId)}/_close`, "POST", {
            force: true,
          });
          closed++;
        } catch {
          /* best-effort */
        }
      }

      addLog(
        `  ✓ Stopped ${stopped} datafeed(s), flushed ${flushed} job(s), closed ${closed} — anomaly scores preserved`
      );
    } catch {
      addLog(
        "  ⚠ Could not freeze ML jobs — close them manually in Kibana to preserve anomaly scores"
      );
    }
  }, [elasticUrl, apiKey, addLog, mlProxy]);

  const { mlState, startMLTraining, stopMLTraining, mlLoopRef } = useMLTrainingLoop(
    shipWithOverride,
    abortRef,
    { onResetJobs: resetMlJobs, onStopDatafeeds: stopAndCloseMlJobs }
  );

  const pct = progress.total > 0 ? Math.round((progress.sent / progress.total) * 100) : 0;
  const totalSelected = isTracesMode ? selectedTraceServices.length : selectedServices.length;

  const wizardCanGoNext = useMemo(() => {
    switch (activePage) {
      case "connection":
        return connectionStepComplete;
      case "setup":
      case "services":
      case "security":
        return true;
      case "config":
        return totalSelected > 0;
      default:
        return false;
    }
  }, [activePage, connectionStepComplete, totalSelected]);

  const totalServices = useMemo(() => {
    if (isTracesMode) return config.traceServices.length;
    if (eventType === "metrics") return config.metricsSupportedServiceIds.size;
    return serviceGroupsForLogsWizard.flatMap((g) => serviceIdsInGroup(g)).length;
  }, [
    isTracesMode,
    eventType,
    config.traceServices.length,
    config.metricsSupportedServiceIds,
    serviceGroupsForLogsWizard,
  ]);

  // ─── Estimated volume ──────────────────────────────────────────────────────
  const estimatedDocs = isTracesMode
    ? totalSelected * tracesPerService
    : totalSelected * logsPerService;
  const estimatedBatches = totalSelected > 0 ? Math.ceil(estimatedDocs / batchSize) : 0;

  const canShip = !!(
    totalSelected &&
    (dryRun ||
      (elasticUrl &&
        apiKey &&
        !(
          validationErrors.elasticUrl ||
          validationErrors.apiKey ||
          (!isTracesMode && validationErrors.indexPrefix)
        )))
  );

  const estimatedMBNum = isTracesMode
    ? parseFloat(((estimatedDocs * 3) / 1024).toFixed(1))
    : parseFloat(((estimatedDocs * 1.5) / 1024).toFixed(1));

  const restartWizard = useCallback(() => {
    setStatus(null);
    setProgress({ sent: 0, total: 0, errors: 0, phase: "main" });
    navigateToPage("connection");
  }, [navigateToPage]);

  const shipAgain = useCallback(() => {
    setStatus(null);
    setProgress({ sent: 0, total: 0, errors: 0, phase: "main" });
  }, []);

  const reconfigure = useCallback(() => {
    setStatus(null);
    setProgress({ sent: 0, total: 0, errors: 0, phase: "main" });
    navigateToPage("config");
  }, [navigateToPage]);

  const layoutBranding = unifiedMode
    ? { headerLogoSrc: UNIFIED_HEADER_CLOUD_MARK_SRC, headerLogoAlt: "Cloud" }
    : config.branding;
  const vendorCard = unifiedMode ? unifiedVendorCard(unifiedMode.cloudVendor) : null;

  return (
    <AppLayout
      branding={layoutBranding}
      wizardSteps={wizardStepsDisplay}
      headerAppTitle={unifiedMode ? "Cloud Loadgen for Elastic" : undefined}
      headerVendorBadge={
        unifiedMode && vendorCard
          ? {
              logoSrc: vendorCard.logoSrcDarkBg,
              logoAlt: vendorCard.logoAlt,
            }
          : undefined
      }
      headerWordmarkSrc={unifiedMode ? UNIFIED_HEADER_WORDMARK_SRC : undefined}
      activePage={activePage}
      onNavigate={navigateToPage}
      footer={
        <WizardFooter
          activePage={activePage}
          onNavigate={navigateToPage}
          stepIds={wizardStepIds}
          canGoNext={wizardCanGoNext}
        />
      }
      status={status}
      totalSelected={totalSelected}
      totalServices={totalServices}
      scheduleActive={scheduleActive}
      scheduleCurrentRun={scheduleCurrentRun}
      scheduleRunsCompleted={scheduleRunsCompleted}
      scheduleTotalRuns={scheduleTotalRuns}
      isConnected={!!(elasticUrl && apiKey)}
      hasServicesSelected={totalSelected > 0}
      isSetupDone={setupHasInstalled}
    >
      <Suspense
        fallback={
          <div
            style={{
              padding: "2rem",
              textAlign: "center",
              color: "var(--euiColorSubdued, #69707d)",
            }}
          >
            Loading…
          </div>
        }
      >
        {activePage === "welcome" && (
          <LandingPage
            isUnifiedCloud={!!unifiedMode}
            onGetStarted={() => navigateToPage("connection")}
          />
        )}

        {activePage === "ship" && (
          <ShipPage
            status={status}
            progress={progress}
            pct={pct}
            totalSelected={totalSelected}
            estimatedDocs={estimatedDocs}
            estimatedMB={estimatedMBNum}
            estimatedBatches={estimatedBatches}
            isTracesMode={isTracesMode}
            eventType={eventType}
            tracesPerService={tracesPerService}
            logsPerService={logsPerService}
            dryRun={dryRun}
            scheduleEnabled={scheduleEnabled}
            scheduleTotalRuns={scheduleTotalRuns}
            scheduleIntervalMin={scheduleIntervalMin}
            scheduleActive={scheduleActive}
            scheduleCurrentRun={scheduleCurrentRun}
            scheduleRunsCompleted={scheduleRunsCompleted}
            nextRunAt={nextRunAt}
            countdown={countdown}
            scheduleResumeNotice={scheduleResumeNotice}
            canShip={canShip}
            onShip={mlState.active ? () => {} : scheduleEnabled ? startSchedule : ship}
            onStop={() => {
              abortRef.current = true;
              scheduleLoopRef.current?.abort();
              mlLoopRef.current?.abort();
            }}
            onPreview={generatePreview}
            onDryRunChange={setDryRun}
            onScheduleEnabledChange={setScheduleEnabled}
            onScheduleTotalRunsChange={setScheduleTotalRuns}
            onScheduleIntervalMinChange={setScheduleIntervalMin}
            onRestartWizard={restartWizard}
            onShipAgain={shipAgain}
            onReconfigure={reconfigure}
            preview={preview}
            mlState={mlState}
            mlTrainingConfig={mlTrainingConfig}
            onMLTrainingConfigChange={setMLTrainingConfig}
            onStartMLTraining={() => startMLTraining(mlTrainingConfig)}
            onStopMLTraining={stopMLTraining}
          />
        )}

        {activePage === "connection" && (
          <ConnectionPage
            unifiedCloudPicker={
              unifiedMode
                ? { vendor: unifiedMode.cloudVendor, onChange: unifiedMode.onCloudVendorChange }
                : undefined
            }
            deploymentType={deploymentType}
            serverlessProjectType={serverlessProjectType}
            elasticUrl={elasticUrl}
            kibanaUrl={effectiveKibanaUrl}
            apiKey={apiKey}
            indexPrefix={indexPrefix}
            isTracesMode={isTracesMode}
            eventType={eventType}
            connectionStatus={connectionStatus}
            connectionMsg={connectionMsg}
            validationErrors={validationErrors}
            ingestionSource={ingestionSource}
            otlpWireMode={otlpWireMode}
            apmEndpointUrl={apmEndpointUrl}
            onOtlpWireModeChange={setOtlpWireMode}
            onApmEndpointUrlChange={setApmEndpointUrl}
            onDeploymentTypeChange={setDeploymentType}
            onServerlessProjectTypeChange={handleServerlessProjectTypeChange}
            onElasticUrlChange={(val) => {
              setElasticUrl(val);
              setValidationErrors((prev) => ({ ...prev, elasticUrl: "" }));
            }}
            onKibanaUrlChange={setKibanaUrl}
            onApiKeyChange={(val) => {
              setApiKey(val);
              setValidationErrors((prev) => ({ ...prev, apiKey: "" }));
            }}
            onIndexPrefixChange={(val) => {
              setIndexPrefix(val);
              setValidationErrors((prev) => ({ ...prev, indexPrefix: "" }));
            }}
            onEventTypeChange={handleEventTypeChange}
            onTestConnection={handleTestConnection}
            onIngestionSourceChange={setIngestionSource}
            onExportConfig={exportConfig}
            onImportConfig={importConfig}
            onResetConfig={clearSavedConfig}
            onBlurElasticUrl={() =>
              setValidationErrors((prev) => ({
                ...prev,
                elasticUrl: validateElasticUrl(elasticUrl).valid
                  ? ""
                  : (validateElasticUrl(elasticUrl).message ?? ""),
              }))
            }
            onBlurApiKey={() =>
              setValidationErrors((prev) => ({
                ...prev,
                apiKey: validateApiKey(apiKey).valid ? "" : (validateApiKey(apiKey).message ?? ""),
              }))
            }
            onBlurIndexPrefix={() =>
              setValidationErrors((prev) => ({
                ...prev,
                indexPrefix: validateIndexPrefix(indexPrefix).valid
                  ? ""
                  : (validateIndexPrefix(indexPrefix).message ?? ""),
              }))
            }
            ingestionOverrideOptions={config.ingestionOverrideOptions}
            ingestionResetNotice={ingestionResetNotice}
            ingestionOverrideCompatibleHint={ingestionOverrideCompatibleHint}
            spaces={discoveredSpaces}
            spaceId={kibanaSpaceId}
            spacesMsg={spacesMsg}
            onSpaceChange={setKibanaSpaceId}
          />
        )}

        {activePage === "setup" && (
          <SetupPage
            key={config.id}
            loadSetupBundle={config.loadSetupBundle}
            cloudId={config.id}
            serviceGroups={config.serviceGroups}
            selectedShipServiceIds={isTracesMode ? selectedTraceServices : selectedServices}
            elasticUrl={elasticUrl}
            kibanaUrl={effectiveKibanaUrl}
            kibanaSpaceId={kibanaSpaceId}
            apiKey={apiKey}
            isServerless={deploymentType === "serverless" || isServerless}
            serverlessProjectType={
              deploymentType === "serverless" ? serverlessProjectType : undefined
            }
            setupLogPersistenceKey={`${LS_KEY}:setupActivity`}
            onInstallComplete={() => setSetupHasInstalled(true)}
            onUninstallComplete={() => setSetupHasInstalled(false)}
            onReinstallComplete={() => setSetupHasInstalled(true)}
          />
        )}

        {(activePage === "services" || activePage === "security") && (
          <ServicesPage
            cloudId={config.id}
            isTracesMode={isTracesMode}
            eventType={eventType}
            selectedServices={selectedServices}
            selectedTraceServices={selectedTraceServices}
            onSelectedServicesChange={setSelectedServices}
            onSelectedTraceServicesChange={setSelectedTraceServices}
            totalSelected={totalSelected}
            totalServices={totalServices}
            collapsedGroups={collapsedGroups}
            onToggleGroup={(gid) => setCollapsedGroups((prev) => ({ ...prev, [gid]: !prev[gid] }))}
            onExpandAllGroups={() => setCollapsedGroups({})}
            ingestionSource={ingestionSource}
            serviceGroups={serviceGroupsForLogsWizard}
            traceServices={config.traceServices}
            ingestionMeta={config.ingestionMeta}
            metricsSupportedServiceIds={config.metricsSupportedServiceIds}
            serviceIcons={config.serviceIcons}
            pageTitle={activePage === "security" ? "Advanced data types" : "Service selection"}
            gridHeading={
              activePage === "security" ? "Select advanced data types" : "Select services"
            }
            pageCallout={
              activePage === "security" && deploymentType === "serverless"
                ? chainedEventsServerlessCallout
                : undefined
            }
            selectAll={() => {
              if (isTracesMode) {
                setSelectedTraceServices(config.traceServices.map((s) => s.id));
              } else if (eventType === "metrics") {
                setSelectedServices(
                  config.allServiceIds.filter((id) => config.metricsSupportedServiceIds.has(id))
                );
              } else if (activePage === "security") {
                setSelectedServices((prev) => [...new Set([...prev, ...findingsIds])]);
              } else {
                setSelectedServices((prev) => [
                  ...new Set([
                    ...prev.filter((id) => findingsIds.has(id)),
                    ...config.allServiceIds.filter((id) => !findingsIds.has(id)),
                  ]),
                ]);
              }
            }}
            selectNone={() => {
              if (isTracesMode) {
                setSelectedTraceServices([]);
              } else if (activePage === "security") {
                setSelectedServices((prev) => prev.filter((id) => !findingsIds.has(id)));
              } else {
                setSelectedServices((prev) => prev.filter((id) => findingsIds.has(id)));
              }
            }}
            toggleService={(id) => {
              if (isTracesMode) {
                setSelectedTraceServices((prev) =>
                  prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
                );
              } else {
                setSelectedServices((prev) =>
                  prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]
                );
              }
            }}
            toggleGroupSelection={(gid) => {
              const group = serviceGroupsForLogsWizard.find((g) => g.id === gid);
              if (!group) return;
              let groupIds = serviceIdsInGroup(group);
              if (eventType === "metrics") {
                groupIds = groupIds.filter((id) => config.metricsSupportedServiceIds.has(id));
              }
              if (groupIds.length === 0) return;
              const allSelected = groupIds.every((id) => selectedServices.includes(id));
              if (allSelected) {
                setSelectedServices((prev) => prev.filter((id) => !groupIds.includes(id)));
              } else {
                setSelectedServices((prev) => [...new Set([...prev, ...groupIds])]);
              }
            }}
            getEffectiveSource={getEffectiveSource}
          />
        )}

        {activePage === "config" && (
          <ConfigPage
            eventType={eventType}
            isTracesMode={isTracesMode}
            logsPerService={logsPerService}
            tracesPerService={tracesPerService}
            errorRate={errorRate}
            batchSize={batchSize}
            batchDelayMs={batchDelayMs}
            injectAnomalies={injectAnomalies}
            showPipelineOrchestration={selectedServices.includes("data-pipeline-chain")}
            pipelineOrchestration={pipelineOrchestration}
            onLogsPerServiceChange={setLogsPerService}
            onTracesPerServiceChange={setTracesPerService}
            onErrorRateChange={setErrorRate}
            onBatchSizeChange={setBatchSize}
            onBatchDelayMsChange={setBatchDelayMs}
            onInjectAnomaliesChange={setInjectAnomalies}
            onPipelineOrchestrationChange={setPipelineOrchestration}
          />
        )}

        {activePage === "anomalies" && (
          <AnomaliesPage
            injectAnomalies={injectAnomalies}
            onInjectAnomaliesChange={setInjectAnomalies}
          />
        )}

        {activePage === "log" && (
          <ActivityPage log={log} preview={preview} onDownloadLog={downloadLog} />
        )}
      </Suspense>
    </AppLayout>
  );
}
