import { describe, expect, it } from "vitest";
import { dashboardDefToImportNdjsonLine } from "./dashboardToImportNdjson";
import type { DashboardDef } from "./types";

const modules = import.meta.glob("../../installer/*-custom-dashboards/*-dashboard.json", {
  eager: true,
}) as Record<string, { default?: DashboardDef } & DashboardDef>;

describe("saved-object fallback conversion", () => {
  it("converts every installer dashboard (all panel shapes) without throwing", async () => {
    const entries = Object.entries(modules);
    expect(entries.length).toBeGreaterThan(400);
    for (const [file, mod] of entries) {
      const def = (mod.default ?? mod) as DashboardDef;
      await expect(dashboardDefToImportNdjsonLine(def), file).resolves.toBeTruthy();
    }
  });
});
