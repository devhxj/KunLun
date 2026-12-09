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

interface Shape {
  /** Real or already-filled metric the value scales from. */
  of?: string;
  ratio?: number;
  /** Fixed daily base for keys with no driver. */
  base?: number;
  swing?: number;
  /** Sum of other metrics, mirroring a backend formula (ng = lng + cng). */
  sum?: string[];
  /** Ratios and stock levels do not accumulate over a longer period. */
  level?: boolean;
}

/** Share of total discounts carried by each of the nine offers. */
const OFFER_WEIGHTS = [28, 14, 12, 9, 11, 7, 5, 6, 8];

/**
 * Per-key shape of the invented series, as a share of a driver metric so the
 * demo figures stay plausible against the real sales they sit beside.
 * Evaluate in this order so dependencies are ready regardless of API key order.
 */
const SHAPES: Record<string, Shape> = {
  // new energy — CNG runs a fraction of LNG; ng follows the backend formula
  cng: { of: "lng", ratio: 0.42, swing: 0.3 },
  ng: { sum: ["lng", "cng"] },
  kwh: { base: 18600, swing: 0.28 },
  chgpergun: { base: 142, swing: 0.2, level: true },
  chgfee: { base: 0.42, swing: 0.1, level: true },
  chgguns: { base: 8, level: true },
  chgrev: { base: 7800, swing: 0.25 },
  // gross profit lines — a margin on the volume/revenue beside them
  gasgp: { of: "oil", ratio: 760, swing: 0.16 },
  nggp: { of: "ng", ratio: 540, swing: 0.2 },
  chggp: { of: "kwh", ratio: 0.21, swing: 0.24 },
  neogp: { sum: ["nggp", "chggp"] },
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
  // operating ratios and stock levels
  lossrate: { base: 0.23, swing: 0.3, level: true },
  guntimes: { base: 268, swing: 0.18 },
  gunvol: { base: 1.68, swing: 0.15, level: true },
  eff: { base: 41.5, swing: 0.12, level: true },
  cardratio: { base: 58.2, swing: 0.12, level: true },
  conv: { base: 24.6, swing: 0.15, level: true },
  invdays: { base: 38.4, swing: 0.12, level: true },
  deadsku: { base: 42, swing: 0.3, level: true },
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

const DAY_MS = 86400000;

/** Units that count discrete things, so a fractional example reads as wrong. */
const COUNT_UNITS = new Set(["个", "次", "人", "把", "天"]);

/** Day multipliers for flow metrics with no real driver to scale from. */
function periodDays(
  asof: Date,
  overview: AmoebaOverview,
): Record<AmoebaDim, number> {
  const yearStart = Date.UTC(asof.getUTCFullYear(), 0, 1);
  return {
    d: 1,
    m: asof.getUTCDate(),
    y: 1 + (asof.getTime() - yearStart) / DAY_MS,
    range: 1,
    [overview.dim]: Math.max(1, overview.period_days),
  };
}

function fillValue(
  shape: Shape,
  key: string,
  period: AmoebaDim,
  metrics: Record<string, AmoebaMetricCard>,
  asof: string,
  days: number,
): number | null {
  if (shape.sum) {
    const parts = shape.sum.map((part) => metrics[part]?.dims?.[period]);
    let total = 0;
    for (const value of parts) {
      if (value == null) return null;
      total += value;
    }
    return total;
  }
  const seed = `${key}:${period}:${asof}`;
  if (shape.of) {
    const driver = metrics[shape.of]?.dims?.[period];
    if (driver == null || shape.ratio == null) return null;
    return driver * shape.ratio * wobble(seed, shape.swing);
  }
  if (shape.base == null) return null;
  return shape.base * (shape.level ? 1 : days) * wobble(seed, shape.swing);
}

/** Budget attainment the source cannot compute yet, as a plausible percentage. */
function fillBudgetPct(key: string, asof: string): number {
  return 78 + noise(`budget:${key}:${asof}`) * 38;
}

/**
 * A daily series around the card's daily value. Reuses the source's own dates
 * (it returns the window with null values for unserved keys) so the example
 * line covers exactly the period the board asked for.
 */
function fillSpark(
  card: AmoebaMetricCard,
  daily: number | null,
  asof: string,
  windowDays: number,
): AmoebaMetricCard["spark"] {
  if (daily == null) return [];
  let dates = (card.spark ?? []).map(({ date }) => date);
  if (!dates.length) {
    const end = Date.parse(asof);
    if (!Number.isFinite(end)) return [];
    dates = Array.from({ length: windowDays }, (_, i) =>
      new Date(end - (windowDays - 1 - i) * DAY_MS).toISOString().slice(0, 10),
    );
  }
  return dates.map((date) => ({
    date,
    value: Number(
      (daily * wobble(`${card.metric_key}:spark:${date}`, 0.18)).toFixed(2),
    ),
  }));
}

const anyReported = (card: AmoebaMetricCard) =>
  Object.values(card.dims).some((value) => value != null);

const hasRealSpark = (card: AmoebaMetricCard) =>
  (card.spark ?? []).some(({ value }) => value != null);

/**
 * Return an overview whose empty demo-only metrics carry invented figures.
 *
 * A card the source reports for any period stays real (a partial real card
 * keeps its gaps rather than mixing in examples). Nothing is written back to
 * the API layer: this is display fill for an incomplete data source.
 */
export function withDemoFill(overview: AmoebaOverview): AmoebaOverview {
  if (!overview.asof) return overview;
  const asof: string = overview.asof;
  const days = periodDays(new Date(asof), overview);
  const periods: AmoebaDim[] =
    overview.dim === "range" ? ["d", "m", "y", "range"] : ["d", "m", "y"];
  const metrics: Record<string, AmoebaMetricCard> = { ...overview.metrics };
  const supported = new Set(overview.supported_metric_keys);
  function install(
    card: AmoebaMetricCard,
    dims: AmoebaMetricCard["dims"],
    level = false,
  ) {
    const shown = dims[overview.dim];
    if (shown == null) return;
    const key = card.metric_key;
    const comparisons = { ...card.comparisons };
    for (const period of periods) {
      if (dims[period] == null || comparisons[period] != null) continue;
      comparisons[period] =
        period === "m"
          ? fillBudgetPct(key, asof)
          : (noise(`delta:${key}:${period}:${asof}`) - 0.42) * 24;
    }
    const daily = dims.d ?? (level ? shown : shown / days[overview.dim]);
    const example = {
      ...card,
      dims,
      comparisons,
      [DEMO_FLAG]: true,
      spark: hasRealSpark(card)
        ? card.spark
        : fillSpark(
            card,
            daily,
            asof,
            overview.dim === "range" ? Math.min(days.range, 7) : 7,
          ),
    };
    metrics[key] = example;
  }
  for (const [key, shape] of Object.entries(SHAPES)) {
    const card = metrics[key];
    if (!card || supported.has(key) || anyReported(card)) continue;
    const dims = { ...card.dims };
    for (const period of periods) {
      const value = fillValue(shape, key, period, metrics, asof, days[period]);
      if (value == null) continue;
      dims[period] =
        card.format === "money" || COUNT_UNITS.has(card.unit)
          ? Math.round(value)
          : Number(value.toFixed(2));
    }
    install(card, dims, shape.level);
  }

  const offers = OFFER_WEIGHTS.map((weight, index) => ({
    card: overview.metrics[`dis${index + 1}`],
    weight,
  }));
  const missing = offers.filter(
    ({ card }) => card && !supported.has(card.metric_key) && !anyReported(card),
  );
  const allocated = missing.map((): AmoebaMetricCard["dims"] => ({}));
  for (const period of periods) {
    const total = metrics.dis?.dims[period];
    if (total == null || total < 0 || !missing.length) continue;
    // Reserve the share of disabled offers and of partially reported cards
    // with no value for this period. Only allocate amounts for eligible cards.
    const known = offers.filter(({ card }) => card?.dims[period] != null);
    const balance = Math.round(
      (total - known.reduce((sum, { card }) => sum + card.dims[period]!, 0)) *
        100,
    );
    if (balance < 0) continue;
    const weightLeft = 100 - known.reduce((sum, row) => sum + row.weight, 0);
    let cumulative = 0;
    for (const [index, row] of missing.entries()) {
      const before = Math.round((balance * cumulative) / weightLeft);
      cumulative += row.weight;
      allocated[index][period] =
        (Math.round((balance * cumulative) / weightLeft) - before) / 100;
    }
  }
  for (const [index, { card }] of missing.entries()) {
    install(card, { ...card.dims, ...allocated[index] });
  }
  return { ...overview, metrics };
}
