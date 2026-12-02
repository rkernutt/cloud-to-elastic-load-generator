#!/usr/bin/env node
/**
 * Rewrite installer/{aws,gcp,azure}-custom-rules/*.json from classic
 * `.es-query` definitions to Kibana 9.6 Universal Alerting rules.
 *
 * Safe to re-run: rules that already have kind "alert" and query.base
 * are left unchanged.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { classicRuleToUniversal } from "./_lib/universalAlert.mjs";

const ROOT = join(import.meta.dirname, "..");
const DIRS = ["aws-custom-rules", "gcp-custom-rules", "azure-custom-rules"];

let converted = 0;
let unchanged = 0;

for (const dir of DIRS) {
  const abs = join(ROOT, "installer", dir);
  for (const file of readdirSync(abs).filter((name) => name.endsWith(".json"))) {
    const path = join(abs, file);
    const data = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(data.rules)) {
      throw new Error(`${path} is missing a rules array`);
    }
    data.rules = data.rules.map((rule) => {
      const already = rule?.kind === "alert" && rule.query?.base;
      const next = classicRuleToUniversal(rule);
      if (already) unchanged++;
      else converted++;
      const base = next.query?.base ?? "";
      if (!base.includes("FROM ") || base.length > 10000) {
        throw new Error(`${next.id} produced an invalid ES|QL query (${base.length} chars)`);
      }
      if (next.query.breach?.segment && next.query.breach.segment.length > 10000) {
        throw new Error(`${next.id} breach segment is too long`);
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(next.id) || next.id.length > 150) {
        throw new Error(`${next.id} is not a valid Universal Alerting id`);
      }
      if (!next.metadata?.name || next.metadata.name.length > 256) {
        throw new Error(`${next.id} is missing a valid name`);
      }
      if (next.metadata.description && next.metadata.description.length > 1024) {
        throw new Error(`${next.id} description exceeds 1024 characters`);
      }
      return next;
    });
    writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  }
}

console.log(`Converted ${converted} rules (${unchanged} already universal).`);
