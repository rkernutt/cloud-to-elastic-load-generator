/**
 * Convert Cloud Loadgen classic `.es-query` rules into Kibana 9.6
 * Universal Alerting rule bodies, and build the v2 artifacts array.
 *
 * Universal Alerting is a separate system from classic Kibana alerting.
 * Rules are created with PUT /api/alerting/v2/rules/{id}.
 */

export const ALERTING_V2_RULE_PATH = "/api/alerting/v2/rules";

const ROUTING_TAG = "cloudloadgen";

function esqlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function esqlLiteral(value) {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value == null) return "NULL";
  return esqlString(value);
}

function unwrapValue(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    if ("value" in raw) return raw.value;
    if ("query" in raw) return raw.query;
  }
  return raw;
}

function likeExpr(field, pattern, caseInsensitive) {
  const text = caseInsensitive ? String(pattern).toLowerCase() : String(pattern);
  const lhs = caseInsensitive ? `TO_LOWER(${field})` : field;
  return `${lhs} LIKE ${esqlString(text)}`;
}

function clauseToEsql(clause) {
  if (!clause || typeof clause !== "object" || Array.isArray(clause)) {
    throw new Error(`Unsupported query clause: ${JSON.stringify(clause)}`);
  }
  const keys = Object.keys(clause);
  if (keys.length !== 1) {
    throw new Error(`Expected a single query clause, got ${keys.join(", ")}`);
  }
  const type = keys[0];
  const body = clause[type];

  if (type === "bool") return boolToEsql(body);
  if (type === "match_all") return null;

  if (
    type === "term" ||
    type === "match" ||
    type === "match_phrase" ||
    type === "wildcard" ||
    type === "regexp" ||
    type === "prefix"
  ) {
    const [field, raw] = Object.entries(body)[0];
    if (type === "term") return `${field} == ${esqlLiteral(unwrapValue(raw))}`;
    if (type === "regexp") return `${field} RLIKE ${esqlLiteral(unwrapValue(raw))}`;
    if (type === "prefix") {
      const value = unwrapValue(raw);
      return likeExpr(field, `${value}*`, raw?.case_insensitive === true);
    }
    const pattern = type === "wildcard" ? unwrapValue(raw) : `*${unwrapValue(raw)}*`;
    return likeExpr(field, pattern, raw?.case_insensitive === true);
  }

  if (type === "terms") {
    const [field, values] = Object.entries(body)[0];
    const list = (Array.isArray(values) ? values : (values?.values ?? [])).map(esqlLiteral);
    return `${field} IN (${list.join(", ")})`;
  }

  if (type === "range") {
    const [field, ops] = Object.entries(body)[0];
    const parts = [];
    if (ops.gt != null) parts.push(`${field} > ${esqlLiteral(ops.gt)}`);
    if (ops.gte != null) parts.push(`${field} >= ${esqlLiteral(ops.gte)}`);
    if (ops.lt != null) parts.push(`${field} < ${esqlLiteral(ops.lt)}`);
    if (ops.lte != null) parts.push(`${field} <= ${esqlLiteral(ops.lte)}`);
    if (parts.length === 0) throw new Error(`Empty range on ${field}`);
    return parts.join(" AND ");
  }

  if (type === "exists") return `${body.field} IS NOT NULL`;

  throw new Error(`Unsupported query clause type: ${type}`);
}

function asList(node) {
  if (node == null) return [];
  return Array.isArray(node) ? node : [node];
}

function isWrapped(expr) {
  if (!expr.startsWith("(") || !expr.endsWith(")")) return false;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) return i === expr.length - 1;
    }
  }
  return false;
}

/** Parenthesize mixed boolean expressions so AND/OR grouping does not depend on precedence. */
function paren(expr) {
  if (isWrapped(expr) || (!expr.includes(" AND ") && !expr.includes(" OR "))) return expr;
  return `(${expr})`;
}

function boolToEsql(bool) {
  const andParts = [];
  for (const clause of [...asList(bool.filter), ...asList(bool.must)]) {
    const expr = clauseToEsql(clause);
    if (expr) andParts.push(paren(expr));
  }
  const ors = asList(bool.should).map(clauseToEsql).filter(Boolean).map(paren);
  if (ors.length === 1) andParts.push(ors[0]);
  else if (ors.length > 1) andParts.push(`(${ors.join(" OR ")})`);
  for (const clause of asList(bool.must_not)) {
    const expr = clauseToEsql(clause);
    if (expr) andParts.push(`NOT (${expr})`);
  }
  if (andParts.length === 0) return null;
  if (andParts.length === 1) return andParts[0];
  return andParts.map(paren).join(" AND ");
}

export function dslFilterToWhere(esQuery) {
  const parsed = typeof esQuery === "string" ? JSON.parse(esQuery) : esQuery;
  const query = parsed.query ?? parsed;
  return clauseToEsql(query);
}

function fromClause(index) {
  const patterns = (Array.isArray(index) ? index : [index]).filter(Boolean);
  if (patterns.length === 0) throw new Error("Rule is missing an index pattern");
  return `FROM ${patterns.join(", ")}`;
}

function descriptionFromGuide(guide) {
  if (typeof guide !== "string" || !guide.trim()) return undefined;
  const body = guide.replace(/^#[^\n]*\n+/, "").trim();
  const paragraph = (body.split(/\n\s*\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  if (!paragraph) return undefined;
  if (paragraph.length <= 1024) return paragraph;
  return `${paragraph.slice(0, 1021)}...`;
}

function splitTopLevel(source, separator) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === '"') quote = false;
      continue;
    }
    if (c === '"') {
      quote = true;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === separator && depth === 0) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(source.slice(start));
  return parts;
}

/** Grouping columns from the first top-level `STATS ... BY` in an ES|QL query. */
export function groupingFieldsFromEsql(esql) {
  let depth = 0;
  let quote = false;
  let statsAt = -1;
  for (let i = 0; i < esql.length; i++) {
    const c = esql[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === '"') quote = false;
      continue;
    }
    if (c === '"') {
      quote = true;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && esql.slice(i, i + 7).toUpperCase() === "| STATS") {
      statsAt = i;
      break;
    }
  }
  if (statsAt < 0) return undefined;

  depth = 0;
  quote = false;
  let byAt = -1;
  for (let i = statsAt + 7; i < esql.length; i++) {
    const c = esql[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === '"') quote = false;
      continue;
    }
    if (c === '"') {
      quote = true;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && c === "|") break;
    else if (depth === 0 && esql.slice(i, i + 4).toUpperCase() === " BY ") {
      byAt = i + 4;
      break;
    }
  }
  if (byAt < 0) return undefined;

  depth = 0;
  quote = false;
  let end = esql.length;
  for (let i = byAt; i < esql.length; i++) {
    const c = esql[i];
    if (quote) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === '"') quote = false;
      continue;
    }
    if (c === '"') {
      quote = true;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && c === "|") {
      end = i;
      break;
    }
  }

  const fields = splitTopLevel(esql.slice(byAt, end), ",")
    .map((part) => {
      const trimmed = part.trim();
      const alias = trimmed.match(/^([A-Za-z_][\w.]*)\s*=/);
      return alias ? alias[1] : trimmed.split(/\s+/)[0];
    })
    .filter(Boolean)
    .slice(0, 16);
  return fields.length > 0 ? { fields } : undefined;
}

/**
 * Convert one classic rule definition into a Universal Alerting rule.
 * Loadgen-only fields (`relatedDashboards`, `investigationGuide`) are kept
 * on the object and stripped by installers before the API call.
 */
export function classicRuleToUniversal(rule) {
  if (rule?.kind === "alert" && rule.query?.base) return rule;
  const params = rule.params ?? {};
  const description = descriptionFromGuide(rule.investigationGuide);
  const converted = {
    id: rule.id,
    enabled: false,
    kind: "alert",
    metadata: {
      name: rule.name,
      ...(description ? { description } : {}),
      tags: rule.tags ?? [],
      routing_tags: rule.tags?.length ? rule.tags : [ROUTING_TAG],
    },
    schedule: {
      every: rule.schedule?.interval ?? "5m",
      lookback: `${params.timeWindowSize ?? 15}${params.timeWindowUnit ?? "m"}`,
    },
    time_field: params.timeField || "@timestamp",
    recovery: { strategy: "no_breach" },
    no_data: { strategy: "ignore" },
  };

  if (params.searchType === "esqlQuery" || params.esqlQuery?.esql) {
    const base = params.esqlQuery.esql;
    converted.query = { base };
    const grouping = groupingFieldsFromEsql(base);
    if (grouping) converted.grouping = grouping;
  } else if (params.esQuery) {
    const where = dslFilterToWhere(params.esQuery);
    const source = fromClause(params.index);
    converted.query = {
      base: where
        ? `${source} | WHERE ${where} | STATS hits = COUNT(*)`
        : `${source} | STATS hits = COUNT(*)`,
      breach: {
        segment: `WHERE hits ${params.thresholdComparator ?? ">"} ${Array.isArray(params.threshold) ? params.threshold[0] : params.threshold}`,
      },
    };
    converted.builder = { type: "threshold" };
  } else {
    throw new Error(`Rule ${rule.id} has no esQuery or esqlQuery`);
  }

  if (Array.isArray(rule.relatedDashboards) && rule.relatedDashboards.length > 0) {
    converted.relatedDashboards = rule.relatedDashboards;
  }
  if (typeof rule.investigationGuide === "string" && rule.investigationGuide.length > 0) {
    converted.investigationGuide = rule.investigationGuide;
  }
  return converted;
}

/**
 * Artifacts for PUT /api/alerting/v2/rules/{id}.
 * `resolveDashboardId` returns a dashboard id for a title, or a falsy value
 * when that dashboard should not be linked.
 */
export function buildUniversalRuleArtifacts({
  relatedDashboards,
  investigationGuide,
  resolveDashboardId,
} = {}) {
  const artifacts = [];
  if (typeof investigationGuide === "string" && investigationGuide.trim()) {
    const content =
      investigationGuide.length > 50000 ? investigationGuide.slice(0, 50000) : investigationGuide;
    artifacts.push({ id: "runbook", type: "runbook", data: { content } });
  }
  const titles = Array.isArray(relatedDashboards)
    ? relatedDashboards.filter((title) => typeof title === "string" && title.length > 0)
    : [];
  titles.forEach((title, index) => {
    const dashboardId = resolveDashboardId?.(title);
    if (!dashboardId) return;
    artifacts.push({
      id: `dashboard-${index + 1}`,
      type: "dashboard",
      data: { dashboard_id: dashboardId },
    });
  });
  return artifacts.length > 0 ? artifacts : null;
}

/** Body accepted by the Universal Alerting API. Drops loadgen-only fields. */
export function universalRuleRequestBody(rule, resolveDashboardId) {
  const artifacts = buildUniversalRuleArtifacts({
    relatedDashboards: rule.relatedDashboards,
    investigationGuide: rule.investigationGuide,
    resolveDashboardId,
  });
  return {
    enabled: rule.enabled === true,
    kind: rule.kind,
    metadata: rule.metadata,
    schedule: rule.schedule,
    time_field: rule.time_field,
    query: rule.query,
    recovery: rule.recovery,
    no_data: rule.no_data,
    ...(rule.grouping ? { grouping: rule.grouping } : {}),
    ...(rule.builder ? { builder: rule.builder } : {}),
    ...(artifacts ? { artifacts } : {}),
  };
}
