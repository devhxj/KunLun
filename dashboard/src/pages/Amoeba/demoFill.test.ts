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

  it("keeps counted examples whole", () => {
    const filled = withDemoFill(
      overview([{ ...card("deadsku", null), unit: "个" }]),
    );
    const value = filled.metrics.deadsku.dims.d!;
    expect(Number.isInteger(value)).toBe(true);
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

  it("fills gas totals after their components in every period", () => {
    const source = overview([
      card("neogp", null, "money"),
      card("nggp", null, "money"),
      card("chggp", 10, "money"),
      card("ng", null),
      card("cng", null),
      card("lng", 100),
    ]);
    const { metrics } = withDemoFill(source);
    for (const period of ["d", "m", "y"] as const) {
      expect(metrics.ng.dims[period]).toBeCloseTo(
        metrics.lng.dims[period]! + metrics.cng.dims[period]!,
        2,
      );
      expect(metrics.neogp.dims[period]).toBe(
        metrics.nggp.dims[period]! + 10 * { d: 1, m: 26, y: 310 }[period],
      );
    }
    expect(isDemoCard(metrics.ng)).toBe(true);
    expect(
      withDemoFill(overview([card("ng", null), card("lng", 100)])).metrics.ng
        .dims.d,
    ).toBeNull();
  });

  it("replaces all-null daily points and preserves reported trend gaps", () => {
    const missing = {
      ...card("kwh", null),
      spark: [
        { date: "2026-11-27", value: null },
        { date: "2026-11-30", value: null },
      ],
    };
    const { spark } = withDemoFill(overview([missing])).metrics.kwh;
    expect(spark.map(({ date }) => date)).toEqual(["2026-11-27", "2026-11-30"]);
    expect(spark.every(({ value }) => value != null && value > 0)).toBe(true);
    const actual = {
      ...missing,
      spark: [missing.spark[0], { date: "2026-11-30", value: 0 }],
    };
    expect(withDemoFill(overview([actual])).metrics.kwh.spark).toBe(
      actual.spark,
    );
  });

  it("scales a period-only driver by elapsed days for its daily trend", () => {
    const driver = {
      ...card("lng", null),
      dims: { m: 800, y: 800, range: 800 },
    };
    for (const [dim, days] of [
      ["m", 1],
      ["y", 335],
      ["range", 4],
    ] as const) {
      const result = withDemoFill({
        ...overview([card("ng", null), card("cng", null), driver]),
        asof: "2026-12-01",
        dim,
        period_days: days,
      });
      const { spark, dims } = result.metrics.ng;
      expect(dims.d).toBeNull();
      expect(spark.length).toBe(dim === "range" ? days : 7);
      const daily = dims[dim]! / days;
      for (const { value } of spark) {
        expect(value).toBeGreaterThanOrEqual(daily * 0.82 - 0.005);
        expect(value).toBeLessThanOrEqual(daily * 1.18 + 0.005);
      }
    }
  });

  it("allocates all nine discounts to the cent after reserving real offers", () => {
    const offers = Array.from({ length: 9 }, (_, i) =>
      card(`dis${i + 1}`, null, "money"),
    );
    const total = card("dis", 100.01, "money");
    const complete = withDemoFill(
      overview([...offers].reverse().concat(total)),
    );
    expect(
      offers.map(({ metric_key }) => complete.metrics[metric_key].dims.d),
    ).toEqual([28, 14, 12.01, 9, 11, 7, 5, 6, 8]);
    const actual = card("dis1", 25.98, "money");
    const partial = withDemoFill(overview([actual, ...offers.slice(1), total]));
    expect(partial.metrics.dis1).toBe(actual);
    expect(
      offers
        .slice(1)
        .every(({ metric_key }) => isDemoCard(partial.metrics[metric_key])),
    ).toBe(true);
    expect(
      offers.reduce(
        (sum, { metric_key }) =>
          sum + Math.round(partial.metrics[metric_key].dims.d! * 100),
        0,
      ),
    ).toBe(10001);
  });

  it("preserves a card reported in another period including zero", () => {
    for (const dim of ["d", "m", "y", "range"] as const) {
      const actual = {
        ...card("kwh", null),
        dims: { [dim]: 0 },
        comparisons: { m: 0 },
      };
      const result = withDemoFill({
        ...overview([actual]),
        dim: dim === "d" ? "m" : "d",
      });
      expect(result.metrics.kwh).toBe(actual);
      expect(isDemoCard(result.metrics.kwh)).toBe(false);
    }
  });
});
