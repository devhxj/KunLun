/**
 * Metric detail drawer: dims side by side, 30-day trend, leaf ranking.
 */

import { useEffect, useState } from "react";
import { Drawer, Empty, Segmented, Spin } from "antd";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import {
  amoebaApi,
  type AmoebaDim,
  type AmoebaMetricSource,
  type AmoebaMetricDetail,
  type AmoebaMetricCard,
} from "../../api/modules/amoeba";
import {
  formatBudgetPct,
  formatDelta,
  formatMetricValue,
} from "./formatMetricValue";
import styles from "./index.module.less";

interface Props {
  source?: AmoebaMetricSource;
  metricKey: string | null;
  dept: number | null;
  dim: AmoebaDim;
  locale: string;
  onClose: () => void;
  overviewCard?: AmoebaMetricCard;
  asof?: string;
  rangeStart?: string;
  onDimChange?: (dim: AmoebaDim) => void;
  onSelectUnit?: (id: number) => void;
  peerGroup?: { id: number; name: string };
}

export default function MetricDrawer({
  source,
  metricKey,
  dept,
  dim,
  locale,
  onClose,
  overviewCard,
  asof,
  rangeStart,
  onDimChange,
  onSelectUnit,
  peerGroup,
}: Props) {
  const { t } = useTranslation();
  const [detail, setDetail] = useState<AmoebaMetricDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [drawerDim, setDrawerDim] = useState<AmoebaDim>(dim);
  const localDim = onDimChange ? dim : drawerDim;
  const [peers, setPeers] = useState<AmoebaMetricDetail["ranking"] | null>(
    null,
  );
  const peerId = peerGroup?.id;
  useEffect(() => {
    setPeers(null);
    if (peerId == null || !metricKey) return;
    let current = true;
    void amoebaApi
      .leaves({
        source,
        dept: peerId,
        metric: metricKey,
        dim: localDim,
        asof,
        rangeStart: localDim === "range" ? rangeStart : undefined,
      })
      .then(
        (result) => {
          if (current) setPeers(result.rows);
        },
        () => {
          if (current) setPeers(null);
        },
      );
    return () => {
      current = false;
    };
  }, [source, metricKey, localDim, peerId, asof, rangeStart]);

  useEffect(() => setDrawerDim(dim), [dim, metricKey]);

  useEffect(() => {
    if (!metricKey) return;
    let current = true;
    setDetail(null);
    setLoading(true);
    void amoebaApi
      .metricDetail(metricKey, {
        source,
        dept,
        dim: localDim,
        asof,
        rangeStart: localDim === "range" ? rangeStart : undefined,
      })
      .then(
        (result) => {
          if (current) setDetail(result);
        },
        () => {
          if (current) setDetail(null);
        },
      )
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [source, metricKey, dept, localDim, asof, rangeStart]);

  const zh = locale.toLowerCase().startsWith("zh");
  const card = detail?.metric;
  const trend = (detail?.trend ?? []).map((p) => ({
    date: localDim === "range" ? p.date : p.date.slice(5),
    value: p.value,
  }));
  const ranking = peers ?? detail?.ranking ?? [];
  const maxValue = Math.max(1, ...ranking.map((row) => Math.abs(row.value)));

  return (
    <Drawer
      open={Boolean(metricKey)}
      onClose={onClose}
      width={560}
      destroyOnHidden
      title={
        card ? (zh ? card.name_zh : card.name_en) : t("amoeba.drawer.title")
      }
    >
      <div className={styles.drawerBody}>
        <Segmented
          value={localDim}
          onChange={(v) => (onDimChange ?? setDrawerDim)(v as AmoebaDim)}
          options={(localDim === "range"
            ? (["range", "d", "m", "y"] as const)
            : (["d", "m", "y"] as const)
          ).map((d) => ({
            value: d,
            label: t(`amoeba.dim.${d}`),
          }))}
        />

        {loading && !detail ? (
          <div className={styles.center}>
            <Spin />
          </div>
        ) : !card ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("amoeba.empty")}
          />
        ) : (
          <>
            <div className={styles.drawerValue}>
              {formatMetricValue(
                card.dims[localDim],
                card.format,
                card.unit,
                locale,
              )}
              {card.delta_pct !== null && card.delta_pct !== undefined && (
                <span
                  className={cx(
                    styles.delta,
                    card.delta_pct > 0 ? styles.up : styles.down,
                  )}
                >
                  {formatDelta(card.delta_pct)}
                </span>
              )}
              {card.budget_pct !== null && card.budget_pct !== undefined && (
                <span className={styles.delta}>
                  {t("amoeba.budget")} {formatBudgetPct(card.budget_pct)}
                </span>
              )}
            </div>

            {overviewCard && (
              <>
                <p>{zh ? overviewCard.note_zh : overviewCard.note_en}</p>
                {overviewCard.formula && (
                  <p>
                    <code>{overviewCard.formula}</code>
                  </p>
                )}
                <dl className={styles.drawerPeriods}>
                  {(localDim === "range"
                    ? (["range", "d", "m", "y"] as const)
                    : (["d", "m", "y"] as const)
                  ).map((p) => (
                    <div key={p}>
                      <dt>{t(`amoeba.dim.${p}`)}</dt>
                      <dd>
                        {formatMetricValue(
                          overviewCard.dims[p],
                          card.format,
                          card.unit,
                          locale,
                        )}
                      </dd>
                      <small>
                        {t(
                          p === "m"
                            ? "amoeba.budget"
                            : p === "range"
                            ? "amoeba.previousPeriod"
                            : p === "d"
                            ? "amoeba.mom"
                            : "amoeba.yoy",
                        )}{" "}
                        {p === "m"
                          ? formatBudgetPct(overviewCard.comparisons?.m) || "—"
                          : formatDelta(overviewCard.comparisons?.[p]) || "—"}
                      </small>
                    </div>
                  ))}
                  {(["m", "y"] as const).map((p) => (
                    <div key={p}>
                      <dt>
                        {t(
                          p === "m"
                            ? "amoeba.pay.monthBudget"
                            : "amoeba.drawer.yearBudget",
                        )}
                      </dt>
                      <dd>
                        {formatMetricValue(
                          overviewCard.budgets?.[p],
                          card.format,
                          card.unit,
                          locale,
                        )}
                      </dd>
                      <small>
                        {t("amoeba.budget")}{" "}
                        {overviewCard.budgets?.[p] &&
                        overviewCard.dims[p] != null
                          ? formatBudgetPct(
                              (100 * overviewCard.dims[p]!) /
                                overviewCard.budgets[p]!,
                            )
                          : "—"}
                      </small>
                    </div>
                  ))}
                  <div>
                    <dt>{t("amoeba.drawer.previousYear")}</dt>
                    <dd>
                      {formatMetricValue(
                        overviewCard.previous_year,
                        card.format,
                        card.unit,
                        locale,
                      )}
                    </dd>
                  </div>
                </dl>
              </>
            )}
            <h4 className={styles.drawerSection}>
              {t(
                localDim === "range"
                  ? "amoeba.rangeTrend"
                  : "amoeba.drawer.trend",
              )}
            </h4>
            <div className={styles.trendChart}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={trend}
                  margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                >
                  <CartesianGrid
                    stroke="var(--fn-border-secondary)"
                    strokeDasharray="3 3"
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: "var(--fn-text-tertiary)", fontSize: 11 }}
                  />
                  <YAxis
                    tick={{ fill: "var(--fn-text-tertiary)", fontSize: 11 }}
                    width={56}
                  />
                  <RechartsTooltip
                    formatter={(v) => Number(v ?? 0).toLocaleString("en-US")}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke="var(--fn-color-brand)"
                    strokeWidth={1.8}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <h4 className={styles.drawerSection}>
              {t("amoeba.drawer.ranking")}
              {peers !== null && peerGroup && ` · ${peerGroup.name}`}
            </h4>
            {ranking.length > 0 ? (
              <ul className={styles.ranking}>
                {ranking.map((row, idx) => (
                  <li key={row.department_id}>
                    <span className={styles.rankNo}>{idx + 1}</span>
                    {onSelectUnit && row.department_id !== dept ? (
                      <button
                        type="button"
                        className={cx(styles.rankName, styles.comparisonUnit)}
                        onClick={() => onSelectUnit(row.department_id)}
                      >
                        {row.name}
                      </button>
                    ) : (
                      <span
                        className={styles.rankName}
                        aria-current={
                          row.department_id === dept ? "true" : undefined
                        }
                      >
                        {row.name}
                      </span>
                    )}
                    <span className={styles.rankBarWrap}>
                      <span
                        className={styles.rankBar}
                        style={{
                          width: `${(Math.abs(row.value) / maxValue) * 100}%`,
                        }}
                      />
                    </span>
                    <span className={styles.rankValue}>
                      {formatMetricValue(row.value, card.format, "", locale)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("amoeba.drawer.noRanking")}
              />
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}
