/*
 * Demo fill for metrics the MCP source cannot serve yet.
 *
 * `docs/amoeba-mcp-source.md`: hub_ai currently maps gas, die, lng, oilcust,
 * noncust, rev, nonoilgp and invcost. Charging, CNG, profit, discounts, the
 * gross-profit lines and every budget have no source condition, so those cards
 * come back empty and the overview reads half-blank.
 *
 * This module fills only the *display* layer, and every filled figure is
 * flagged `demo` so the board can mark it as an example. Real values always
 * win: once the source serves a key, the fill for it stops being applied.
 */
import type {
  AmoebaDim,
  AmoebaMetricCard,
  AmoebaOverview,
} from "../../api/modules/amoeba";

/** Metric keys whose values are invented until the source supplies them. */
const DEMO_METRIC_KEYS = new Set([
  "cng",
  "kwh",
  "chgpergun",
  "chgfee",
  "chgguns",
  "chgrev",
  "profit",
  "exp",
  "tax",
  "dis",
  "gasgp",
  "nggp",
  "chggp",
  "neogp",
  "dis_gas",
  "dis_die",
  "dis_non",
  "dis_onoff",
  "pay",
  "oilPay",
  "nonPay",
  "lossrate",
  "guntimes",
  "gunvol",
  "eff",
  "cardratio",
  "conv",
  "invdays",
  "deadsku",
  "tonnonoil",
  "tonnonoilgp",
  ...Array.from({ length: 9 }, (_, i) => `dis${i + 1}`),
]);

/**
 * Per-key shape of the invented series, as a share of a driver metric so the
 * demo figures stay plausible against the real sales they sit beside.
 *
 * `of` names the real metric the value is derived from; `ratio` scales it.
 * Keys with no driver use `base` directly.
 */
const SHAPES: Record<
  string,
  { of?: string; ratio?: number; base?: number; swing?: number }
> = {
  // new energy — CNG runs a fraction of LNG; charging is seeded flat
  cng: { of: "lng", ratio: 0.42, swing: 0.3 },
  kwh: { base: 18600, swing: 0.28 },
  chgpergun: { base: 142, swing: 0.2 },
  chgfee: { base: 0.42, swing: 0.1 },
  chgguns: { base: 8 },
  chgrev: { base: 7800, swing: 0.25 },
  // gross profit lines — a margin on the real volume/revenue
  gasgp: { of: "oil", ratio: 760, swing: 0.16 },
  nggp: { of: "ng", ratio: 540, swing: 0.2 },
  chggp: { of: "kwh", ratio: 0.21, swing: 0.24 },
  neogp: { of: "ng", ratio: 540, swing: 0.2 },
  // cost and profit
  exp: { of: "rev", ratio: 0.21, swing: 0.1 },
  tax: { of: "rev", ratio: 0.06, swing: 0.1 },
  profit: { of: "rev", ratio: 0.33, swing: 0.3 },
  // discounts
  dis: { of: "oil", ratio: 168, swing: 0.22 },
  dis_gas: { of: "gas", ratio: 118, swing: 0.2 },
  dis_die: { of: "die", ratio: 64, swing: 0.2 },
  dis_non: { of: "rev", ratio: 0.031, swing: 0.25 },
  dis_onoff: { of: "oil", ratio: 61, swing: 0.3 },
  // pay
  pay: { of: "rev", ratio: 0.052, swing: 0.15 },
  oilPay: { of: "oil", ratio: 86, swing: 0.15 },
  nonPay: { of: "rev", ratio: 0.019, swing: 0.2 },
  // operating ratios
  lossrate: { base: 0.23, swing: 0.3 },
  guntimes: { base: 268, swing: 0.18 },
  gunvol: { base: 1.68, swing: 0.15 },
  eff: { base: 41.5, swing: 0.12 },
  cardratio: { base: 58.2, swing: 0.12 },
  conv: { base: 24.6, swing: 0.15 },
  invdays: { base: 38.4, swing: 0.12 },
  deadsku: { base: 42, swing: 0.3 },
  tonnonoil: { of: "rev", ratio: 0 },
  tonnonoilgp: { of: "nonoilgp", ratio: 0 },
};

/** Deterministic 0..1 noise, so a given scope and date always fill the same. */
function noise(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

function wobble(seed: string, swing = 0): number {
  return 1 + (noise(seed) - 0.5) * 2 * swing;
}

export const DEMO_FLAG = "__demo" as const;

/** True when this card's figures were invented by the demo fill. */
export function isDemoCard(
  card?: Pick<AmoebaMetricCard, "metric_key"> | null,
): boolean {
  if (!card) return false;
  return (card as Record<string, unknown>)[DEMO_FLAG] === true;
}

const PERIODS: AmoebaDim[] = ["d", "m", "y", "range"];

/** Period multipliers used when a demo key has no real driver to scale from. */
const PERIOD_SCALE: Record<string, number> = { d: 1, m: 26, y: 310, range: 7 };

function fillValue(
  key: string,
  period: AmoebaDim,
  metrics: Record<string, AmoebaMetricCard>,
  asof: string,
  isRate: boolean,
): number | null {
  const shape = SHAPES[key];
  if (!shape) return null;
  const seed = `${key}:${period}:${asof}`;
  if (shape.of) {
    const driver = metrics[shape.of]?.dims?.[period];
    if (driver == null) return null;
    const ratio = shape.ratio ?? 1;
    if (!ratio) return null;
    return driver * ratio * wobble(seed, shape.swing);
  }
  if (shape.base == null) return null;
  // Rates do not accumulate over a longer period; flow metrics do.
  const scale = isRate ? 1 : PERIOD_SCALE[period] ?? 1;
  return shape.base * scale * wobble(seed, shape.swing);
}

/** Budget attainment the source cannot compute yet, as a plausible percentage. */
function fillBudgetPct(key: string, asof: string): number {
  return 78 + noise(`budget:${key}:${asof}`) * 38;
}

function fillSpark(
  card: AmoebaMetricCard,
  value: number | null,
  asof: string,
): AmoebaMetricCard["spark"] {
  if (value == null) return [];
  const days = 7;
  const end = Date.parse(asof);
  if (!Number.isFinite(end)) return [];
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(end - (days - 1 - i) * 86400000);
    const date = day.toISOString().slice(0, 10);
    return {
      date,
      value: value * wobble(`${card.metric_key}:spark:${date}`, 0.18),
    };
  });
}

/**
 * Return an overview whose empty demo-only metrics carry invented figures.
 *
 * Cards the source already fills are returned untouched. Nothing is written
 * back to the API layer: this is display fill for an incomplete data source.
 */
export function withDemoFill(overview: AmoebaOverview): AmoebaOverview {
  const asof = overview.asof ?? "2026-01-01";
  const metrics: Record<string, AmoebaMetricCard> = { ...overview.metrics };
  // Two passes: seed the independent keys first so derived ones can scale off
  // them (chggp needs kwh, neogp needs ng).
  for (const pass of [0, 1]) {
    for (const [key, card] of Object.entries(metrics)) {
      if (!DEMO_METRIC_KEYS.has(key)) continue;
      const shape = SHAPES[key];
      if (!shape) continue;
      // First pass fills the keys with no driver, second the derived ones.
      if (pass === 0 ? Boolean(shape.of) : !shape.of) continue;
      // A key the source already reports for the current period stays real.
      if (card.dims?.[overview.dim] != null) continue;
      const isRate =
        card.format === "percent" ||
        /rate|ratio|days|fee|pergun|vol|times/.test(key);
      const dims = { ...card.dims };
      let filled = false;
      for (const period of PERIODS) {
        if (dims[period] != null) continue;
        const value = fillValue(key, period, metrics, asof, isRate);
        if (value == null) continue;
        dims[period] =
          card.format === "money"
            ? Math.round(value)
            : Number(value.toFixed(2));
        filled = true;
      }
      if (!filled) continue;
      const comparisons = { ...(card.comparisons ?? {}) };
      for (const period of PERIODS) {
        if (comparisons[period] != null) continue;
        comparisons[period] =
          period === "m"
            ? fillBudgetPct(key, asof)
            : (noise(`delta:${key}:${period}:${asof}`) - 0.42) * 24;
      }
      const next: AmoebaMetricCard & { [DEMO_FLAG]?: boolean } = {
        ...card,
        dims,
        comparisons,
        spark: card.spark?.length
          ? card.spark
          : fillSpark(card, dims[overview.dim] ?? null, asof),
      };
      next[DEMO_FLAG] = true;
      metrics[key] = next;
    }
  }
  return { ...overview, metrics };
}
