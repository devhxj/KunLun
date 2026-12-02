import { describe, expect, it } from "vitest";
import type {
  AmoebaMetricCard,
  AmoebaOverview,
} from "../../api/modules/amoeba";
import { isDemoCard, withDemoFill } from "./demoFill";

function card(
  key: string,
  value: number | null,
  format = "number",
): AmoebaMetricCard {
  return {
    metric_key: key,
    category: "core",
    sort: 1,
    name_zh: key,
    name_en: key,
    unit: "吨",
    format,
    color: "",
    note_zh: "",
    note_en: "",
    formula: "",
    dims: {
      d: value,
      m: value == null ? null : value * 26,
      y: value == null ? null : value * 310,
    },
    comparisons: {},
    delta_pct: null,
    delta_kind: null,
    budget_value: null,
    budget_pct: null,
    spark: [],
  };
}

function overview(metrics: AmoebaMetricCard[]): AmoebaOverview {
  return {
    asof: "2026-11-30",
    dim: "d",
    period_days: 1,
    groups: [],
    metrics: Object.fromEntries(metrics.map((m) => [m.metric_key, m])),
  };
}

describe("withDemoFill", () => {
  it("fills an empty demo-only metric and flags it as an example", () => {
    const filled = withDemoFill(overview([card("kwh", null)]));
    const kwh = filled.metrics.kwh;
    expect(kwh.dims.d).toBeGreaterThan(0);
    expect(isDemoCard(kwh)).toBe(true);
    expect(kwh.spark.length).toBe(7);
  });

  it("never overwrites a value the source already reports", () => {
    // kwh is demo-eligible, but here the source reports it.
    const source = overview([card("kwh", 4200)]);
    const filled = withDemoFill(source);
    expect(filled.metrics.kwh.dims.d).toBe(4200);
    expect(isDemoCard(filled.metrics.kwh)).toBe(false);
  });

  it("leaves real MCP metrics untouched even when empty", () => {
    // gas is served by hub_ai; a gap there is real and must stay visible as a gap.
    const filled = withDemoFill(overview([card("gas", null)]));
    expect(filled.metrics.gas.dims.d).toBeNull();
    expect(isDemoCard(filled.metrics.gas)).toBe(false);
  });

  it("scales a derived example off the real driver it sits beside", () => {
    const filled = withDemoFill(
      overview([card("lng", 100), card("cng", null)]),
    );
    const cng = filled.metrics.cng.dims.d!;
    // CNG is seeded at ~42% of LNG with a ±30% swing.
    expect(cng).toBeGreaterThan(100 * 0.42 * 0.7);
    expect(cng).toBeLessThan(100 * 0.42 * 1.3);
  });

  it("fills a budget attainment for the month comparison", () => {
    const filled = withDemoFill(
      overview([card("profit", null, "money"), card("rev", 50000, "money")]),
    );
    const pct = filled.metrics.profit.comparisons?.m;
    expect(pct).toBeGreaterThanOrEqual(78);
    expect(pct).toBeLessThanOrEqual(116);
  });

  it("is deterministic for the same scope and date", () => {
    const a = withDemoFill(overview([card("kwh", null)]));
    const b = withDemoFill(overview([card("kwh", null)]));
    expect(a.metrics.kwh.dims.d).toBe(b.metrics.kwh.dims.d);
  });

  it("does not mutate the overview it is given", () => {
    const source = overview([card("kwh", null)]);
    withDemoFill(source);
    expect(source.metrics.kwh.dims.d).toBeNull();
    expect(isDemoCard(source.metrics.kwh)).toBe(false);
  });
});
