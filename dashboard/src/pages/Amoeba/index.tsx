import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Empty, Table } from "antd";
import { Area, AreaChart, ResponsiveContainer, YAxis } from "recharts";
import { ChevronRight, FolderUp, MapPin, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import cx from "classnames";
import {
  amoebaApi,
  type AmoebaDepartmentNode,
  type AmoebaDim,
  type AmoebaInsight,
  type AmoebaInsightLevel,
  type AmoebaMetricCard,
  type AmoebaNarrative,
  type AmoebaOverview,
  type AmoebaSharedBoard,
} from "../../api/modules/amoeba";
import { BoardPeriodPicker, useBoardPeriod } from "./BoardPeriod";
import MetricDrawer from "./MetricDrawer";
import OrganizationPicker from "./OrganizationPicker";
import PumpjackLoader from "./PumpjackLoader";
import SharedBoards from "./SharedBoards";
import {
  BudgetRing,
  LEVEL_ICONS,
  MeterList,
  MetricIcon,
  QUICK_ICONS,
  SectionIcon,
  SegmentedBar,
  TrendExplorer,
  toneOf,
  toneStyle,
  type Part,
} from "./boardVisuals";
import {
  formatBudgetPct,
  formatDelta,
  formatMetricValue,
} from "./formatMetricValue";
import styles from "./index.module.less";

const DIM_OPTIONS = ["d", "m", "y"] as const;

function displayPeriods(dim: AmoebaDim): readonly AmoebaDim[] {
  return dim === "range" ? ["range", ...DIM_OPTIONS] : DIM_OPTIONS;
}

const COMPARISON_LABELS = {
  d: "amoeba.mom",
  m: "amoeba.budget",
  y: "amoeba.yoy",
  range: "amoeba.previousPeriod",
} as const;

/** Fuel volumes split in the 分品类 section, in validated colour order. */
const FUEL_MIX_KEYS = ["gas", "die", "lng", "cng"] as const;
/** Gross-margin lines compared in the 效益 section. */
const MARGIN_KEYS = ["gasgp", "nonoilgp", "nggp", "chggp"] as const;
const DISCOUNT_ROLLUPS = ["dis_gas", "dis_die", "dis_non", "dis_onoff"];

/* ------------------------------------------------------------- fragments -- */

function useLocaleName() {
  const { i18n } = useTranslation();
  const locale = i18n.language ?? "en";
  return useCallback(
    (card: AmoebaMetricCard) =>
      locale.toLowerCase().startsWith("zh") ? card.name_zh : card.name_en,
    [locale],
  );
}

function useLocaleNote() {
  const { i18n } = useTranslation();
  const locale = i18n.language ?? "en";
  return useCallback(
    (card: AmoebaMetricCard) =>
      locale.toLowerCase().startsWith("zh") ? card.note_zh : card.note_en,
    [locale],
  );
}

function DeltaTag({ card }: { card: AmoebaMetricCard }) {
  const { t } = useTranslation();
  if (card.delta_pct !== null && card.delta_pct !== undefined) {
    const direction =
      card.delta_pct > 0 ? "up" : card.delta_pct < 0 ? "down" : null;
    return (
      <span className={cx(styles.delta, direction && styles[direction])}>
        {direction === "up" ? "↑ " : direction === "down" ? "↓ " : ""}
        {formatDelta(card.delta_pct)}
        <small>
          {" "}
          {t(
            card.delta_kind === "previous_period"
              ? "amoeba.previousPeriod"
              : card.delta_kind === "yoy"
              ? "amoeba.yoy"
              : "amoeba.mom",
          )}
        </small>
      </span>
    );
  }
  if (card.budget_pct !== null && card.budget_pct !== undefined) {
    const positive = card.budget_pct >= 100;
    return (
      <span className={cx(styles.delta, positive ? styles.up : styles.down)}>
        {t("amoeba.budget")} {formatBudgetPct(card.budget_pct)}
      </span>
    );
  }
  return null;
}

function PeriodComparison({
  card,
  period,
}: {
  card: AmoebaMetricCard;
  period: AmoebaDim;
}) {
  const { t } = useTranslation();
  const value = card.comparisons?.[period];
  return (
    <span
      className={cx(
        styles.periodComparison,
        value != null &&
          (period === "m" ? value >= 100 : value >= 0) &&
          styles.up,
        value != null &&
          (period === "m" ? value < 100 : value < 0) &&
          styles.down,
      )}
    >
      {t(COMPARISON_LABELS[period])}{" "}
      {period === "m"
        ? formatBudgetPct(value) || "—"
        : formatDelta(value) || "—"}
    </span>
  );
}

/** Signed mini bar around a center axis: left = negative, right = positive. */
function DeltaBar({ pct }: { pct: number | null }) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) {
    return <span className={styles.deltaBarEmpty}>—</span>;
  }
  const clamped = Math.max(-50, Math.min(50, pct));
  const width = Math.abs(clamped) / 50;
  const negative = clamped < 0;
  return (
    <span className={styles.deltaBar} title={formatDelta(pct)}>
      <i
        className={cx(negative ? styles.deltaBarNeg : styles.deltaBarPos)}
        style={{ width: `${width * 50}%` }}
      />
    </span>
  );
}

/* ------------------------------------------------------------- card kinds -- */

function KpiCard({
  card,
  dim,
  nameOf,
  note,
  locale,
  onClick,
  selected,
}: {
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  nameOf: (c: AmoebaMetricCard) => string;
  note: string;
  locale: string;
  onClick: () => void;
  selected?: boolean;
}) {
  const { t } = useTranslation();
  const compactNumber = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumSignificantDigits: 3,
    useGrouping: false,
  });
  const formatSecondary = (value: number | null | undefined) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    card.format !== "percent"
      ? compactNumber.format(value)
      : formatMetricValue(value, card.format, "", locale);
  // Month budget attainment gets its own meter, so the text figure is not
  // repeated beside the month value.
  const budget = card.comparisons ? card.comparisons.m : card.budget_pct;
  const hasBudget = budget != null && Number.isFinite(budget);
  return (
    <button
      type="button"
      className={cx(styles.card, styles.kpi)}
      style={toneStyle(toneOf(card.metric_key))}
      onClick={onClick}
      aria-pressed={selected}
    >
      <div className={styles.kpiTop}>
        <MetricIcon card={card} size={16} badge />
        <span className={styles.kpiLabel}>{nameOf(card)}</span>
        {note && (
          <span className={styles.kpiHint} title={note}>
            {note}
          </span>
        )}
        <ChevronRight className={styles.cardGo} size={14} aria-hidden />
      </div>
      <div className={styles.kpiMain}>
        <b title={formatMetricValue(card.dims[dim], card.format, "", locale)}>
          {formatMetricValue(card.dims[dim], card.format, "", locale)}
        </b>
        <small>{card.unit}</small>
        {!(dim === "m" && hasBudget) && (
          <span className={styles.kpiChange}>
            {card.comparisons ? (
              <PeriodComparison card={card} period={dim} />
            ) : (
              <DeltaTag card={card} />
            )}
          </span>
        )}
      </div>
      {hasBudget && (
        <div className={styles.kpiBudget}>
          <small>{t("amoeba.charts.budgetMeter")}</small>
          <span className={styles.budgetTrack} aria-hidden="true">
            <i style={{ width: `${Math.max(0, Math.min(100, budget))}%` }} />
          </span>
          <b className={budget >= 100 ? styles.up : styles.down}>
            {formatBudgetPct(budget)}
          </b>
        </div>
      )}
      <div className={styles.kpiPeriods}>
        {DIM_OPTIONS.filter((period) => period !== dim).map((period) => (
          <span key={period}>
            <small>{t(`amoeba.dim.${period}`)}</small>
            <b
              title={formatMetricValue(
                card.dims[period],
                card.format,
                "",
                locale,
              )}
            >
              {formatSecondary(card.dims[period])}
            </b>
            {card.comparisons && !(period === "m" && hasBudget) && (
              <PeriodComparison card={card} period={period} />
            )}
          </span>
        ))}
      </div>
      {card.spark.some((point) => point.value !== null) && (
        <div className={styles.microTrend} aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={card.spark}>
              <YAxis hide domain={["dataMin", "dataMax"]} />
              <Area
                dataKey="value"
                type="monotone"
                stroke="var(--tone)"
                fill="var(--tone)"
                fillOpacity={0.12}
                strokeWidth={1.6}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </button>
  );
}

function TriCard({
  card,
  dim,
  nameOf,
  locale,
  note,
  onClick,
  selected,
}: {
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  nameOf: (c: AmoebaMetricCard) => string;
  locale: string;
  note?: string;
  onClick: () => void;
  selected?: boolean;
}) {
  const { t } = useTranslation();
  const compact = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumSignificantDigits: 3,
    useGrouping: false,
  });
  return (
    <button
      type="button"
      className={cx(styles.card, styles.triCard)}
      style={toneStyle(toneOf(card.metric_key))}
      onClick={onClick}
      aria-pressed={selected}
    >
      <div className={styles.triLabel}>
        <MetricIcon card={card} />
        <span title={note}>{nameOf(card)}</span>
        <small>{card.unit}</small>
      </div>
      <div className={styles.triCells}>
        {displayPeriods(dim).map((d) => {
          const value = card.dims[d];
          const full = formatMetricValue(value, card.format, "", locale);
          return (
            <span
              key={d}
              className={cx(styles.triCell, d === dim && styles.triCellActive)}
            >
              <small>{t(`amoeba.dim.${d}`)}</small>
              <b title={full}>
                {typeof value === "number" &&
                Number.isFinite(value) &&
                card.format !== "percent"
                  ? compact.format(value)
                  : full}
              </b>
              {card.comparisons && <PeriodComparison card={card} period={d} />}
            </span>
          );
        })}
      </div>
      {!card.comparisons && <DeltaTag card={card} />}
    </button>
  );
}

function PayBand({
  cards,
  dim,
  locale,
  onOpen,
  selectedKey,
}: {
  dim: AmoebaDim;
  cards: Record<string, AmoebaMetricCard | undefined>;
  locale: string;
  onOpen: (key: string) => void;
  selectedKey?: string;
}) {
  const { t } = useTranslation();
  const payoutPeriod = dim === "range" ? "range" : "m";
  const pay = cards.pay;
  const oilPay = cards.oilPay;
  const nonPay = cards.nonPay;
  const extras = Object.values(cards).filter((card): card is AmoebaMetricCard =>
    Boolean(card && !["pay", "oilPay", "nonPay"].includes(card.metric_key)),
  );
  return (
    <div className={styles.payBand}>
      <p className={styles.paySlogan}>{t("amoeba.pay.slogan")}</p>
      <div className={styles.payCells}>
        {pay && (
          <button
            type="button"
            className={styles.payMain}
            aria-pressed={
              selectedKey === undefined ? undefined : selectedKey === "pay"
            }
            onClick={() => onOpen("pay")}
          >
            <small>
              {t(
                dim === "range"
                  ? "amoeba.rangePayout"
                  : "amoeba.pay.monthPayout",
              )}
            </small>
            <b>
              {formatMetricValue(
                pay.dims[payoutPeriod],
                pay.format,
                "",
                locale,
              )}
            </b>
            <span className={styles.paySub}>
              {t("amoeba.pay.today")}{" "}
              {formatMetricValue(pay.dims.d, pay.format, "", locale)} ·{" "}
              {t("amoeba.pay.yearTotal")}{" "}
              {formatMetricValue(pay.dims.y, pay.format, "", locale)} ·{" "}
              {t("amoeba.yoy")} {formatDelta(pay.comparisons?.y) || "—"}
            </span>
          </button>
        )}
        {oilPay && (
          <button
            type="button"
            className={styles.payCell}
            aria-pressed={
              selectedKey === undefined ? undefined : selectedKey === "oilPay"
            }
            onClick={() => onOpen("oilPay")}
          >
            <small>
              {t(
                dim === "range"
                  ? "amoeba.pay.rangeOilPayout"
                  : "amoeba.pay.oilPayout",
              )}
            </small>
            <b>
              {formatMetricValue(
                oilPay.dims[payoutPeriod],
                oilPay.format,
                "",
                locale,
              )}
            </b>
            <em>
              {(locale.startsWith("zh") ? oilPay.note_zh : oilPay.note_en) ||
                oilPay.formula}
            </em>
          </button>
        )}
        {nonPay && (
          <button
            type="button"
            className={styles.payCell}
            aria-pressed={
              selectedKey === undefined ? undefined : selectedKey === "nonPay"
            }
            onClick={() => onOpen("nonPay")}
          >
            <small>
              {t(
                dim === "range"
                  ? "amoeba.pay.rangeNonPayout"
                  : "amoeba.pay.nonPayout",
              )}
            </small>
            <b>
              {formatMetricValue(
                nonPay.dims[payoutPeriod],
                nonPay.format,
                "",
                locale,
              )}
            </b>
            <em>
              {(locale.startsWith("zh") ? nonPay.note_zh : nonPay.note_en) ||
                nonPay.formula}
            </em>
          </button>
        )}
        {extras.map((card) => (
          <button
            key={card.metric_key}
            type="button"
            className={styles.payCell}
            aria-pressed={
              selectedKey === undefined
                ? undefined
                : selectedKey === card.metric_key
            }
            onClick={() => onOpen(card.metric_key)}
          >
            <small>
              {locale.startsWith("zh") ? card.name_zh : card.name_en}
            </small>
            <b>
              {formatMetricValue(
                card.dims[payoutPeriod],
                card.format,
                card.unit,
                locale,
              )}
            </b>
          </button>
        ))}
        {pay && (
          <div className={styles.payBudget}>
            {pay.comparisons?.m != null && (
              <BudgetRing
                pct={pay.comparisons.m}
                label={t("amoeba.pay.progress")}
              />
            )}
            <div>
              <small>
                {t("amoeba.pay.progress")}{" "}
                {formatBudgetPct(pay.comparisons?.m) || "—"}
              </small>
              <span>
                {t("amoeba.pay.monthBudget")}{" "}
                {formatMetricValue(
                  pay.budgets?.m ??
                    (pay.budget_pct === pay.comparisons?.m
                      ? pay.budget_value
                      : null),
                  pay.format,
                  pay.unit,
                  locale,
                )}
              </span>
              <span>
                {t("amoeba.pay.annualAttainment")}{" "}
                {pay.budgets?.y && pay.dims.y != null
                  ? formatBudgetPct((100 * pay.dims.y) / pay.budgets.y)
                  : "—"}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------- narrative layer (demo 2) ----- */

function TrendPanel({
  cards,
  locale,
  no,
}: {
  cards: AmoebaMetricCard[];
  locale: string;
  no?: string;
}) {
  const nameOf = useLocaleName();
  if (!cards.length) return null;
  const dates = cards.find((card) => card.spark.length)?.spark;
  const first = dates?.[0]?.date;
  const last = dates?.at(-1)?.date;

  return (
    <section id="amoeba-section-trend" className={styles.section}>
      <SectionTitle
        no={no}
        category="trend"
        hint={first && last ? `${first} — ${last}` : undefined}
      />
      <div className={styles.panel}>
        <TrendExplorer cards={cards} locale={locale} nameOf={nameOf} />
      </div>
    </section>
  );
}

const LEVEL_CLASS: Record<AmoebaInsightLevel, string> = {
  risk: styles.lvRisk,
  warn: styles.lvWarn,
  opp: styles.lvOpp,
  info: styles.lvInfo,
};

function InsightList({ items }: { items: AmoebaInsight[] }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <ul className={styles.insightList}>
      {items.map((item, idx) => {
        const LevelIcon = LEVEL_ICONS[item.level];
        return (
          <li key={idx} className={cx(styles.insight, LEVEL_CLASS[item.level])}>
            <span className={styles.insightBadge}>
              <LevelIcon size={13} strokeWidth={2} aria-hidden="true" />
              {t(`amoeba.insights.levels.${item.level}`)}
            </span>
            <div className={styles.insightBody}>
              <b>{item.title}</b>
              <p>{item.evidence}</p>
              {item.action && (
                <p className={styles.insightAction}>
                  <em>{t("amoeba.insights.action")}</em>
                  {item.action}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function UnitComparison({
  overview,
  locale,
  no,
  onDrill,
}: {
  overview: AmoebaOverview;
  locale: string;
  no?: string;
  onDrill: (departmentId: number, name: string) => void;
}) {
  const { t } = useTranslation();
  const nameOf = useLocaleName();
  const rows = overview.comparison?.rows ?? [];
  const metrics = (overview.comparison?.metric_keys ?? [])
    .map((key) => overview.metrics[key])
    .filter(Boolean);
  const columns = metrics.map((card) => ({
    card,
    max: rows.reduce(
      (max, row) => Math.max(max, Math.abs(row.values[card.metric_key] ?? 0)),
      0,
    ),
  }));

  return (
    <section id="amoeba-section-wall" className={styles.section}>
      <SectionTitle no={no} category="wall" />
      <div className={styles.panel}>
        {rows.length && columns.length ? (
          <table
            className={styles.comparisonTable}
            aria-label={t("amoeba.categories.wall")}
          >
            <thead>
              <tr>
                <th scope="col">{t("amoeba.workspace.organization")}</th>
                {columns.map(({ card }) => (
                  <th
                    key={card.metric_key}
                    scope="col"
                    style={toneStyle(toneOf(card.metric_key))}
                  >
                    <MetricIcon card={card} size={13} />
                    {nameOf(card)} <small>{card.unit}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.department_id}>
                  <th scope="row">
                    <button
                      type="button"
                      className={styles.comparisonUnit}
                      onClick={() => onDrill(row.department_id, row.name)}
                    >
                      {row.name}
                    </button>
                  </th>
                  {columns.map(({ card, max }) => {
                    const value = row.values[card.metric_key];
                    return (
                      <td
                        key={card.metric_key}
                        style={toneStyle(toneOf(card.metric_key))}
                      >
                        <span
                          className={styles.comparisonMobileLabel}
                          aria-hidden="true"
                        >
                          {nameOf(card)} <small>{card.unit}</small>
                        </span>
                        <span
                          className={cx(
                            styles.comparisonValue,
                            value != null && value < 0 && styles.down,
                          )}
                        >
                          {formatMetricValue(value, card.format, "", locale)}
                        </span>
                        {value != null && max > 0 && (
                          <span
                            className={styles.comparisonTrack}
                            aria-hidden="true"
                          >
                            <i
                              style={{
                                width: `${(Math.abs(value) / max) * 100}%`,
                              }}
                            />
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("amoeba.workspace.comparisonEmpty")}
          />
        )}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- sections -- */

function useSectionLabel() {
  const { t } = useTranslation();
  return useCallback(
    (category: string) =>
      category === "trend"
        ? t("amoeba.workspace.trend")
        : t(`amoeba.categories.${category}`, { defaultValue: category }),
    [t],
  );
}

function SectionTitle({
  no,
  category,
  hint,
}: {
  no?: string;
  category: string;
  hint?: string;
}) {
  const sectionLabel = useSectionLabel();
  return (
    <div className={styles.sectionHead}>
      {no && (
        <span className={styles.sectionNo} aria-hidden="true">
          {no}
        </span>
      )}
      <h3 className={styles.sectionTitle}>
        <SectionIcon category={category} size={17} />
        {sectionLabel(category)}
      </h3>
      {hint && <span className={styles.sectionHint}>{hint}</span>}
    </div>
  );
}

export function QuickRead({
  overview,
  locale,
}: {
  overview: AmoebaOverview;
  locale: string;
}) {
  const { t } = useTranslation();
  const metrics = overview.metrics;
  const ratio = (
    numerator: number | null | undefined,
    denominator: number | null | undefined,
  ) => (numerator != null && denominator ? numerator / denominator : null);
  const monthDays = Number(overview.asof?.slice(-2));
  const items = [
    [
      "dailyOil",
      overview.dim === "range"
        ? ratio(metrics.oil?.dims.range, overview.period_days)
        : ratio(metrics.oil?.dims.m, monthDays),
      "number",
      t("amoeba.workspace.tonnes"),
    ],
    [
      "fuelMix",
      ratio(metrics.gas?.dims[overview.dim], metrics.die?.dims[overview.dim]),
      "number",
      "",
    ],
    [
      "gasDiscount",
      ratio(
        metrics.dis_gas?.dims[overview.dim],
        metrics.gas?.dims[overview.dim],
      ),
      "number",
      metrics.tonnonoil?.unit ?? "",
    ],
    ["nonFuelMargin", metrics.gprate?.dims[overview.dim], "percent", ""],
    [
      "nonFuelPerTonne",
      metrics.tonnonoil?.dims[overview.dim],
      "number",
      metrics.tonnonoil?.unit ?? "",
    ],
    ["conversion", metrics.conv?.dims[overview.dim], "percent", ""],
    ["oilBudget", metrics.oil?.comparisons?.m, "percent", ""],
    ["discountBudget", metrics.dis?.comparisons?.m, "percent", ""],
    ["monthlyPay", metrics.pay?.dims.m, "money", metrics.pay?.unit ?? ""],
  ] as const;
  return (
    <div className={styles.quickRead}>
      <h2 className={styles.quickReadTitle}>
        {t("amoeba.workspace.quickRead")}
      </h2>
      <dl aria-label={t("amoeba.workspace.quickRead")}>
        {items.map(([key, value, format, unit]) => {
          const Icon = QUICK_ICONS[key];
          return (
            <div key={key}>
              <dt>
                {Icon && (
                  <Icon size={13} strokeWidth={1.8} aria-hidden="true" />
                )}
                {t(`amoeba.workspace.quickMetrics.${key}`)}
              </dt>
              <dd>
                {formatMetricValue(value, format, "", locale)}
                {value != null && unit && <small>{unit}</small>}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

export function SummarySection({
  narrative,
  no,
}: {
  narrative: AmoebaNarrative;
  no?: string;
}) {
  if (!narrative.items.length) return null;
  return (
    <section id="amoeba-section-ai" className={styles.section}>
      <SectionTitle no={no} category="ai" />
      <div className={styles.panel}>
        {narrative.lead && (
          <p className={styles.summaryLead}>{narrative.lead}</p>
        )}
        <InsightList items={narrative.items} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ page -- */

export function ReportMetricGroup({
  overview,
  category,
  keys,
  locale,
  no,
  onOpen,
  selectedKey,
  hint,
}: {
  overview: AmoebaOverview;
  category: string;
  keys: string[];
  locale: string;
  no?: string;
  onOpen: (key: string) => void;
  selectedKey?: string;
  hint?: string;
}) {
  const { t } = useTranslation();
  const nameOf = useLocaleName();
  const noteOf = useLocaleNote();
  const dim = overview.dim;
  const cards = keys.map((key) => overview.metrics[key]).filter(Boolean);
  if (!cards.length) return null;
  const selected = (key: string) =>
    selectedKey === undefined ? undefined : selectedKey === key;
  const open = (key: string) => () => onOpen(key);
  const byKey: Record<string, AmoebaMetricCard | undefined> =
    Object.fromEntries(cards.map((c) => [c.metric_key, c]));
  const partsOf = (list: (AmoebaMetricCard | undefined)[]): Part[] =>
    list
      .filter((card): card is AmoebaMetricCard => card?.dims[dim] != null)
      .map((card) => ({
        key: card.metric_key,
        label: nameOf(card),
        value: card.dims[dim]!,
        tone: toneOf(card.metric_key),
      }));

  let body: React.ReactNode = null;
  if (category === "core") {
    body = (
      <div className={cx(styles.panel, styles.kpiGrid)}>
        {cards.map((card) => (
          <KpiCard
            key={card.metric_key}
            card={card}
            dim={dim}
            nameOf={nameOf}
            note={noteOf(card)}
            locale={locale}
            selected={selected(card.metric_key)}
            onClick={open(card.metric_key)}
          />
        ))}
      </div>
    );
  } else if (category === "pay") {
    body = (
      <PayBand
        dim={dim}
        cards={byKey}
        locale={locale}
        onOpen={onOpen}
        selectedKey={selectedKey}
      />
    );
  } else if (category === "discount") {
    const rollups = DISCOUNT_ROLLUPS.map((key) => byKey[key]).filter(
      (card): card is AmoebaMetricCard => Boolean(card),
    );
    const items = cards.filter((c) => !rollups.includes(c));
    const disTotal = overview.metrics.dis;
    const monthlyItems = items.filter((card) =>
      /^dis[1-9]$/.test(card.metric_key),
    );
    const mixPeriod = dim === "range" ? "range" : "m";
    const discountMix =
      monthlyItems.length === 9 &&
      monthlyItems.every((c) => c.dims[mixPeriod] != null)
        ? monthlyItems.map((c) => ({
            key: c.metric_key,
            label: nameOf(c),
            value: c.dims[mixPeriod]!,
            tone: toneOf(c.metric_key),
          }))
        : [];
    const monthBudget = (card: AmoebaMetricCard) =>
      card.comparisons?.m ?? (dim === "m" ? card.budget_pct : null);
    const shareOf = (card: AmoebaMetricCard) => {
      const total = disTotal?.dims[dim];
      const actual = card.dims[dim];
      return total && actual != null ? (100 * actual) / total : null;
    };
    body = (
      <div className={cx(styles.panel, styles.discountLayout)}>
        <div className={styles.discountCats}>
          <SegmentedBar
            thin
            parts={partsOf(rollups.filter((c) => c.metric_key !== "dis_onoff"))}
            format="money"
            locale={locale}
          />
          {rollups.map((card) => (
            <button
              type="button"
              key={card.metric_key}
              className={cx(styles.card, styles.discountCat)}
              style={toneStyle(toneOf(card.metric_key))}
              aria-pressed={selected(card.metric_key)}
              onClick={open(card.metric_key)}
            >
              <div className={styles.discountCatHead}>
                <span>
                  <i className={styles.swatch} aria-hidden="true" />
                  {nameOf(card)}
                </span>
                <DeltaTag card={card} />
              </div>
              <div className={styles.discountCatValue}>
                {formatMetricValue(card.dims[dim], card.format, "", locale)}
              </div>
              {noteOf(card) && (
                <span className={styles.ruleTag}>{noteOf(card)}</span>
              )}
            </button>
          ))}
        </div>
        <Table
          className={styles.discountTable}
          size="small"
          rowKey="metric_key"
          pagination={false}
          scroll={{ x: "max-content" }}
          dataSource={items}
          summary={() => {
            if (!disTotal) return null;
            return (
              <Table.Summary.Row className={styles.discountTotalRow}>
                <Table.Summary.Cell index={0}>
                  {t("amoeba.discount.total")}
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1}>&nbsp;</Table.Summary.Cell>
                {displayPeriods(dim).map((period, index) => (
                  <Table.Summary.Cell
                    key={period}
                    index={2 + index}
                    align="right"
                  >
                    <b>
                      {formatMetricValue(
                        disTotal.dims[period],
                        disTotal.format,
                        "",
                        locale,
                      )}
                    </b>
                  </Table.Summary.Cell>
                ))}
                <Table.Summary.Cell
                  index={displayPeriods(dim).length + 2}
                  align="right"
                >
                  {dim === "m" ? (
                    formatBudgetPct(disTotal.budget_pct) || "—"
                  ) : (
                    <DeltaBar pct={disTotal.delta_pct} />
                  )}
                </Table.Summary.Cell>
                <Table.Summary.Cell
                  index={displayPeriods(dim).length + 3}
                  align="right"
                >
                  {disTotal.dims[dim] ? "100%" : "—"}
                </Table.Summary.Cell>
                {dim !== "m" && (
                  <Table.Summary.Cell
                    index={displayPeriods(dim).length + 4}
                    align="right"
                  >
                    {formatBudgetPct(monthBudget(disTotal)) || "—"}
                  </Table.Summary.Cell>
                )}
              </Table.Summary.Row>
            );
          }}
          columns={[
            {
              title: t("amoeba.discount.item"),
              sorter: (a, b) => nameOf(a).localeCompare(nameOf(b), locale),
              render: (_v: unknown, record: AmoebaMetricCard) => (
                <button
                  type="button"
                  className={styles.comparisonUnit}
                  aria-pressed={selected(record.metric_key)}
                  onClick={open(record.metric_key)}
                >
                  {nameOf(record)}
                </button>
              ),
            },
            {
              title: t("amoeba.discount.rule"),
              render: (_v: unknown, record: AmoebaMetricCard) =>
                noteOf(record) ? (
                  <span className={styles.ruleTag}>{noteOf(record)}</span>
                ) : null,
            },
            ...displayPeriods(dim).map((d) => ({
              title: t(`amoeba.dim.${d}`),
              align: "right" as const,
              sorter: (a: AmoebaMetricCard, b: AmoebaMetricCard) =>
                (a.dims[d] ?? -Infinity) - (b.dims[d] ?? -Infinity),
              render: (_v: unknown, record: AmoebaMetricCard) =>
                formatMetricValue(record.dims[d], record.format, "", locale),
            })),
            {
              title: t(
                dim === "m"
                  ? "amoeba.budget"
                  : dim === "range"
                  ? "amoeba.previousPeriod"
                  : dim === "y"
                  ? "amoeba.yoy"
                  : "amoeba.mom",
              ),
              align: "center" as const,
              sorter: (a, b) =>
                ((dim === "m" ? monthBudget(a) : a.delta_pct) ?? -Infinity) -
                ((dim === "m" ? monthBudget(b) : b.delta_pct) ?? -Infinity),
              render: (_v: unknown, record: AmoebaMetricCard) =>
                dim === "m" ? (
                  formatBudgetPct(record.budget_pct) || "—"
                ) : (
                  <DeltaBar pct={record.delta_pct} />
                ),
            },
            {
              title: t("amoeba.discount.share"),
              sorter: (a, b) =>
                (shareOf(a) ?? -Infinity) - (shareOf(b) ?? -Infinity),
              align: "right" as const,
              render: (_v: unknown, record: AmoebaMetricCard) => {
                const share = shareOf(record);
                if (share == null) return "—";
                return (
                  <span className={styles.shareCell}>
                    <span className={styles.shareTrack} aria-hidden="true">
                      <i
                        style={{
                          width: `${Math.max(0, Math.min(100, share))}%`,
                        }}
                      />
                    </span>
                    {share.toFixed(1)}%
                  </span>
                );
              },
            },
            ...(dim === "m"
              ? []
              : [
                  {
                    title: t("amoeba.pay.progress"),
                    align: "right" as const,
                    sorter: (a: AmoebaMetricCard, b: AmoebaMetricCard) =>
                      (monthBudget(a) ?? -Infinity) -
                      (monthBudget(b) ?? -Infinity),
                    render: (_: unknown, card: AmoebaMetricCard) =>
                      formatBudgetPct(monthBudget(card)) || "—",
                  },
                ]),
          ]}
        />
        {discountMix.length > 0 && (
          <div className={styles.discountMix}>
            <SegmentedBar
              title={t(
                dim === "range"
                  ? "amoeba.discount.rangeMix"
                  : "amoeba.discount.monthlyMix",
              )}
              parts={discountMix}
              format="money"
              locale={locale}
            />
          </div>
        )}
      </div>
    );
  } else {
    const tiles = (
      <div className={cx(styles.triGrid, category === "ops" && styles.opsGrid)}>
        {cards.map((card) => (
          <TriCard
            key={card.metric_key}
            card={card}
            dim={dim}
            nameOf={nameOf}
            note={noteOf(card)}
            locale={locale}
            selected={selected(card.metric_key)}
            onClick={open(card.metric_key)}
          />
        ))}
      </div>
    );
    // Each section gets the chart form its data calls for: a split of the
    // whole for fuel volumes, ranked bars for the margin lines.
    const fuelMix = partsOf(FUEL_MIX_KEYS.map((key) => byKey[key]));
    const margins = partsOf(MARGIN_KEYS.map((key) => byKey[key]));
    const aside =
      category === "category" && fuelMix.length > 1 ? (
        <SegmentedBar
          title={t("amoeba.charts.fuelMix")}
          parts={fuelMix}
          format="number"
          unit={byKey.gas?.unit}
          locale={locale}
        />
      ) : category === "profit" && margins.length > 1 ? (
        <MeterList
          title={t("amoeba.charts.marginMix")}
          parts={margins}
          format="money"
          locale={locale}
        />
      ) : null;
    body = aside ? (
      <div className={cx(styles.panel, styles.splitPanel)}>
        <div className={styles.splitAside}>{aside}</div>
        {tiles}
      </div>
    ) : (
      <div className={styles.panel}>{tiles}</div>
    );
  }
  return (
    <section
      id={`amoeba-section-${category}`}
      className={styles.section}
      key={category}
    >
      <SectionTitle
        no={no}
        category={category}
        hint={
          hint ?? (category === "core" ? t("amoeba.section.hint") : undefined)
        }
      />
      {body}
    </section>
  );
}

export default function AmoebaPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language ?? "en";
  const [tree, setTree] = useState<AmoebaDepartmentNode[]>([]);
  const [restricted, setRestricted] = useState(false);
  const [dept, setDept] = useState<number | null>(null);
  const [drilldownName, setDrilldownName] = useState<string | null>(null);
  const { dim, asof, rangeStart, setDim } = useBoardPeriod();
  const [activeSection, setActiveSection] = useState("core");
  const [overview, setOverview] = useState<AmoebaOverview | null>(null);
  const [narrative, setNarrative] = useState<AmoebaNarrative>({
    lead: "",
    items: [],
  });
  const [loading, setLoading] = useState(true);
  // null while the list is still loading, so the empty state never flashes.
  const [staticBoards, setStaticBoards] = useState<AmoebaSharedBoard[] | null>(
    null,
  );
  const navigate = useNavigate();
  const [staticBoardsFailed, setStaticBoardsFailed] = useState(false);
  const boardRequest = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [drawerKey, setDrawerKey] = useState<string | null>(null);

  const loadTree = useCallback(async () => {
    try {
      const data = await amoebaApi.tree();
      setTree(data.departments);
      setRestricted(data.restricted);
    } catch (exc) {
      setError(String(exc));
    }
  }, []);

  const loadBoard = useCallback(async () => {
    const requestId = ++boardRequest.current;
    setLoading(true);
    setOverview(null);
    setError(null);
    setNarrative({ lead: "", items: [] });
    const summary = amoebaApi
      .summary({ dept, dim, asof, rangeStart })
      .catch(() => null);
    try {
      const data = await amoebaApi.overview({
        dept,
        dim,
        asof,
        rangeStart,
        includeComparison: true,
      });
      if (boardRequest.current === requestId) {
        setOverview(data);
        void summary.then((result) => {
          if (result && boardRequest.current === requestId)
            setNarrative(result);
        });
      }
    } catch (exc) {
      if (boardRequest.current === requestId) {
        setError(String(exc));
        setOverview(null);
        setNarrative({ lead: "", items: [] });
      }
    } finally {
      if (boardRequest.current === requestId) setLoading(false);
    }
  }, [dept, dim, asof, rangeStart]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  useEffect(() => {
    void loadBoard();
    return () => {
      boardRequest.current += 1;
    };
  }, [loadBoard]);

  useEffect(() => {
    let active = true;
    void amoebaApi.sharedBoards().then(
      (boards) => {
        if (active) setStaticBoards(boards);
      },
      () => {
        if (active) setStaticBoardsFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const deptName = useMemo(
    () =>
      tree.find((d) => d.department_id === dept)?.name ??
      drilldownName ??
      t("amoeba.tree.all"),
    [tree, dept, drilldownName, t],
  );

  const coreCards = (
    overview?.groups.find((group) => group.category === "core")?.metric_keys ??
    []
  )
    .map((key) => overview?.metrics[key])
    .filter((card): card is AmoebaMetricCard => Boolean(card));
  const groups = (overview?.groups ?? []).filter(({ metric_keys }) =>
    metric_keys.some((key) => overview?.metrics[key]),
  );
  const firstLoad = loading && !overview;
  const hasData = Boolean(overview?.asof);
  const showStaticBoards = hasData && staticBoards !== null;
  const navigation = [
    ...groups.map(({ category }) => category),
    ...(coreCards.length ? ["trend"] : []),
    "wall",
    ...(narrative.items.length ? ["ai"] : []),
    ...(showStaticBoards ? ["static"] : []),
  ];
  /** Two-digit section number shown in the heading and the navigation. */
  const sectionNo = (category: string) => {
    const index = navigation.indexOf(category);
    return index < 0 ? undefined : String(index + 1).padStart(2, "0");
  };
  const sectionLabel = useSectionLabel();

  function selectDepartment(departmentId: number | null, name?: string) {
    setDept(departmentId);
    setDrilldownName(name ?? null);
  }

  return (
    <>
      <div className={styles.page}>
        <header className={styles.masthead}>
          <div className={styles.mastheadContext}>
            <div className={styles.mastheadTitle}>
              <h1>{t("pageShell.amoeba.title")}</h1>
              <span className={styles.region}>
                <MapPin size={13} aria-hidden />
                {t("amoeba.workspace.region")}
              </span>
            </div>
            <div className={styles.scopeDate}>
              <span>{deptName}</span>
              {overview?.asof && (
                <time dateTime={overview.asof}>
                  {t("amoeba.workspace.dataDate", { date: overview.asof })}
                </time>
              )}
            </div>
          </div>
          <div className={styles.headerControls}>
            <BoardPeriodPicker />
            <OrganizationPicker
              departments={tree}
              value={dept}
              onSelect={selectDepartment}
            />
            <Button
              aria-label={t("common.refresh")}
              title={t("common.refresh")}
              icon={<RefreshCw size={14} />}
              disabled={loading}
              onClick={() => {
                void loadBoard();
                void loadTree();
              }}
            />
          </div>
        </header>

        {error && (
          <Alert
            type="error"
            showIcon
            className={styles.alert}
            message={error}
          />
        )}
        {restricted && (
          <Alert
            type="info"
            showIcon
            className={styles.alert}
            message={t("amoeba.restricted")}
          />
        )}

        <div className={cx(styles.layout, hasData && styles.withNavigation)}>
          <div className={styles.content} aria-busy={loading}>
            {firstLoad ? (
              <PumpjackLoader />
            ) : !overview?.asof ? (
              <PumpjackLoader empty />
            ) : (
              <>
                <QuickRead overview={overview} locale={locale} />
                {groups.map((g) => (
                  <ReportMetricGroup
                    key={g.category}
                    overview={overview}
                    category={g.category}
                    keys={g.metric_keys}
                    locale={locale}
                    no={sectionNo(g.category)}
                    onOpen={setDrawerKey}
                  />
                ))}
                <TrendPanel
                  cards={coreCards}
                  locale={locale}
                  no={sectionNo("trend")}
                />
                <UnitComparison
                  overview={overview}
                  locale={locale}
                  no={sectionNo("wall")}
                  onDrill={selectDepartment}
                />
                <SummarySection narrative={narrative} no={sectionNo("ai")} />
              </>
            )}
            {showStaticBoards && (
              <section id="amoeba-section-static" className={styles.section}>
                <SectionTitle no={sectionNo("static")} category="static" />
                <div className={styles.panel}>
                  {staticBoards.length ? (
                    <SharedBoards boards={staticBoards} />
                  ) : (
                    <div className={styles.boardsEmpty}>
                      <p>{t("amoeba.sharedBoards.boardEmpty")}</p>
                      <Button
                        icon={<FolderUp size={14} />}
                        onClick={() => navigate("/my-static-boards")}
                      >
                        {t("amoeba.sharedBoards.goUpload")}
                      </Button>
                    </div>
                  )}
                </div>
              </section>
            )}
            {hasData && staticBoardsFailed && (
              <Alert
                type="error"
                message={t("amoeba.sharedBoards.loadFailed")}
              />
            )}
          </div>
          {hasData && (
            <nav
              className={styles.metricNavigation}
              aria-label={t("amoeba.workspace.metricNavigation")}
            >
              <h2>{t("amoeba.workspace.metricNavigation")}</h2>
              {navigation.map((category) => (
                <button
                  type="button"
                  key={category}
                  aria-current={
                    activeSection === category ? "location" : undefined
                  }
                  onClick={() => {
                    document
                      .getElementById(`amoeba-section-${category}`)
                      ?.scrollIntoView({ block: "start" });
                    setActiveSection(category);
                  }}
                >
                  <SectionIcon category={category} size={14} />
                  <span className={styles.navLabel}>
                    {sectionLabel(category)}
                  </span>
                  <span className={styles.navNo} aria-hidden="true">
                    {sectionNo(category)}
                  </span>
                </button>
              ))}
            </nav>
          )}
        </div>
      </div>

      <MetricDrawer
        metricKey={drawerKey}
        asof={asof}
        rangeStart={rangeStart}
        onDimChange={setDim}
        overviewCard={drawerKey ? overview?.metrics[drawerKey] : undefined}
        dept={dept}
        dim={dim}
        locale={locale}
        onClose={() => setDrawerKey(null)}
      />
    </>
  );
}
