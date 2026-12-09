import { useState, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  ChevronRight,
  Droplet,
  Tag,
  Target,
  Trophy,
  Users,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { isDemoCard } from "../demoFill";
import { formatNumber } from "../formatMetricValue";
import {
  readBusinessMetric,
  type BusinessMetricReading,
} from "./businessReportReading";
import type { DemoPageProps } from "./demoPageTypes";
import { oilBusinessReport } from "./oilBusinessReport";
import styles from "./OilDemoPage.module.less";

type Label = readonly [zh: string, en: string];
type Figure = BusinessMetricReading & { label: Label; unit: string };
type Bar = { figure: Figure; color: string };
type Unit = DemoPageProps["units"][number];

const modules = [
  { id: "sales", icon: Droplet, color: "#b31234", tint: "#fce9ec" },
  { id: "budget", icon: Target, color: "#2365a8", tint: "#eaf3fd" },
  { id: "discount", icon: Tag, color: "#996008", tint: "#fdf3df" },
  { id: "customers", icon: Users, color: "#6d4a9e", tint: "#f3edfa" },
  { id: "operations", icon: Activity, color: "#14775e", tint: "#e9f6f1" },
  { id: "benchmark", icon: Trophy, color: "#b31234", tint: "#fce9ec" },
] as const;

const levels = ["province", "branch", "area", "station"] as const;
const levelLabels: Record<Unit["level"], Label> = {
  province: ["省公司", "Province"],
  branch: ["分公司", "Branch"],
  area: ["片区", "Area"],
  station: ["加油站", "Station"],
};
const catalog = new Map(
  oilBusinessReport.flatMap(({ metrics }) =>
    metrics.map((metric) => [metric.label[0], metric] as const),
  ),
);
const titles = new Map(oilBusinessReport.map(({ id, title }) => [id, title]));
const colors = ["#2f6fb5", "#b26a00", "#17876d", "#7b61a9", "#c8102e"];
const benchmarkMetrics = [
  ["oil", ["油品销量", "Fuel sales"], "吨"],
  ["gas", ["汽油", "Gasoline"], "吨"],
  ["die", ["柴油", "Diesel"], "吨"],
  ["lng", ["LNG", "LNG"], "吨"],
  ["guntimes", ["提枪次数", "Nozzle lifts"], "次"],
] as const;
const englishUnits: Record<string, string> = {
  吨: "t",
  元: "CNY",
  万元: "×10k CNY",
  "元/吨": "CNY/t",
  次: "lifts",
  笔: "orders",
  人: "people",
  家: "accounts",
};

// Aggregated Yichang examples from the prototype's 29 November snapshot.
const orderBands = [
  ["0–40", 1221, 13],
  ["40–100", 1043, 54],
  ["100–200", 1829, 156],
  ["200–300", 5541, 264],
  ["300–500", 3177, 411],
  ["500–1,000", 297, 373],
  ["1,000–2,000", 6, 453],
  ["2,000–5,000", 0, 435],
  ["5,000+", 7, 61],
] as const;
const fillUpBands = [
  [
    ["<100", 2264, 5.0],
    ["100–200", 1829, 14.3],
    ["200–300", 5541, 27.9],
    ["300+", 3487, 46.4],
  ],
  [
    ["<500", 898, 34.1],
    ["500–800", 281, 77.0],
    ["800–1,000", 92, 113.7],
    ["1,000–1,500", 226, 152.0],
    ["1,500+", 723, 372.5],
  ],
] as const;

function unitValue(
  data: DemoPageProps["data"],
  id: number,
  key: string,
): number | null {
  return (
    data.unit_values?.[id]?.[key] ??
    data.comparison?.rows.find((row) => row.department_id === id)?.values[
      key
    ] ??
    (key === "oil"
      ? sumFuel(unitValue(data, id, "gas"), unitValue(data, id, "die"))
      : null)
  );
}

function sumFuel(a: number | null, b: number | null) {
  return a != null && b != null ? a + b : null;
}

function Benchmark({
  data,
  units,
  locale,
  onUnit,
}: Pick<DemoPageProps, "data" | "units" | "locale" | "onUnit">) {
  const [leftId, setLeftId] = useState<number>();
  const [rightId, setRightId] = useState<number>();
  const zh = locale === "zh";
  const lang = zh ? 0 : 1;
  const left = units.find((unit) => unit.department_id === leftId) ?? units[0];
  const otherUnits = units.filter(
    (unit) => unit.department_id !== left?.department_id,
  );
  const right =
    otherUnits.find((unit) => unit.department_id === rightId) ?? otherUnits[0];
  const rows = benchmarkMetrics.flatMap(([key, label]) => {
    const a = left ? unitValue(data, left.department_id, key) : null;
    const b = right ? unitValue(data, right.department_id, key) : null;
    if (a == null || b == null) return [];
    const peak = Math.max(a, b);
    const floor = Math.min(a, b);
    const score = (value: number) =>
      peak === floor ? 100 : 60 + ((value - floor) / (peak - floor)) * 40;
    return [{ label: label[lang], left: score(a), right: score(b) }];
  });
  const selected = [left, right];
  return (
    <>
      <div className={styles.benchmarkControls}>
        {selected.map((unit, index) => (
          <label key={index}>
            <span>{zh ? `对象 ${index + 1}` : `Unit ${index + 1}`}</span>
            <select
              value={unit?.department_id ?? ""}
              onChange={(event) =>
                (index === 0 ? setLeftId : setRightId)(
                  Number(event.target.value),
                )
              }
            >
              {units.map(({ department_id, name }) => (
                <option
                  key={department_id}
                  value={department_id}
                  disabled={
                    selected[1 - index]?.department_id === department_id
                  }
                >
                  {name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {rows.length >= 3 ? (
        <ResponsiveContainer width="100%" height={260}>
          <RadarChart data={rows} outerRadius="69%" accessibilityLayer>
            <PolarGrid stroke="#dadce2" />
            <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
            <PolarAngleAxis
              dataKey="label"
              tick={{ fill: "var(--oil-muted)", fontSize: 12 }}
            />
            <Radar
              name={left?.name}
              dataKey="left"
              stroke={colors[4]}
              fill={colors[4]}
              fillOpacity={0.16}
            />
            <Radar
              name={right?.name}
              dataKey="right"
              stroke={colors[0]}
              fill={colors[0]}
              fillOpacity={0.13}
            />
            <Tooltip formatter={(value) => `${formatNumber(Number(value))}%`} />
          </RadarChart>
        </ResponsiveContainer>
      ) : (
        <p className={styles.empty}>
          {zh
            ? "至少需要三项共同上报指标才能绘制雷达图。"
            : "The radar chart needs at least three metrics reported by both units."}
        </p>
      )}
      <div className={styles.tableScroll}>
        <table className={styles.matrix}>
          <thead>
            <tr>
              <th scope="col">{zh ? "指标" : "Metric"}</th>
              {selected.map((unit, index) => (
                <th key={index} scope="col">
                  {unit && (
                    <button
                      type="button"
                      onClick={() => onUnit(unit.department_id)}
                    >
                      {unit.name} <ChevronRight size={13} aria-hidden />
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {benchmarkMetrics.map(([key, label, unit]) => (
              <tr key={key}>
                <th scope="row">{label[lang]}</th>
                {selected.map((selectedUnit, index) => {
                  const value = selectedUnit
                    ? unitValue(data, selectedUnit.department_id, key)
                    : null;
                  return (
                    <td key={index}>
                      {value == null
                        ? "—"
                        : `${formatNumber(value)} ${
                            zh ? unit : englishUnits[unit]
                          }`}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function OilDemoPage({
  data,
  dim,
  level,
  locale,
  sectionId,
  availableSections,
  onSection,
  onMetric,
  unitName,
  units,
  onUnit,
}: DemoPageProps) {
  const zh = locale === "zh";
  const lang = zh ? 0 : 1;
  const t = (label: Label) => label[lang];
  const available = (id: string) => availableSections?.includes(id) ?? true;
  const isOverview = !sectionId || sectionId === "overview";
  const currentModule = modules.find(({ id }) => id === sectionId);
  const sectionTitle = (id: string) =>
    t(titles.get(id) ?? ["经营综述", "Operating overview"]);
  const exampleNote = zh
    ? "宜昌原型示例 · 2026-11-29 快照"
    : "Yichang example · 29 Nov 2026 snapshot";
  const gasoline: Label = ["汽油", "Gasoline"];
  const diesel: Label = ["柴油", "Diesel"];
  const gasFuel: Label = ["天然气", "Natural gas"];
  const report = (name: string): Figure => {
    const metric = catalog.get(name)!;
    return {
      label: metric.label,
      unit: metric.unit,
      ...readBusinessMetric(metric, data, dim),
    };
  };
  const realCard = (key: string) => {
    const card = data.metrics[key];
    return card && !isDemoCard(card) ? card : undefined;
  };
  const figure = (
    label: Label,
    unit: string,
    value: number | null | undefined,
    fallback?: Figure,
    key?: string,
  ): Figure => ({
    label,
    unit,
    ...(value != null
      ? { value, source: "actual", key }
      : { value: fallback?.value, source: fallback?.source ?? "missing" }),
  });
  const sample = (label: Label, unit: string, value: number): Figure => ({
    label,
    unit,
    value,
    source: "example",
  });
  const valueText = ({ value, unit }: Figure) => {
    if (value == null) return "—";
    const number = formatNumber(value);
    if (unit === "%") return `${number}%`;
    return unit
      ? `${number} ${zh ? unit : englishUnits[unit] ?? unit}`
      : number;
  };
  const badge = (reading: Figure) =>
    reading.source === "example" ? (
      <small className={styles.badge}>{zh ? "示例" : "Example"}</small>
    ) : reading.source === "missing" ? (
      <small className={styles.missing}>{zh ? "未上报" : "Not reported"}</small>
    ) : null;
  const inline = (reading: Figure) => (
    <span className={styles.inlineValue}>
      <strong>{valueText(reading)}</strong>
      {badge(reading)}
    </span>
  );

  const oilAt = (period: DemoPageProps["dim"]) =>
    realCard("oil")?.dims[period] ??
    sumFuel(
      realCard("gas")?.dims[period] ?? null,
      realCard("die")?.dims[period] ?? null,
    );
  const gasAt = (period: DemoPageProps["dim"]) =>
    realCard("ng")?.dims[period] ??
    sumFuel(
      realCard("lng")?.dims[period] ?? null,
      realCard("cng")?.dims[period] ?? null,
    );
  // A reported fuel subtotal stays usable if gas grades are still unconnected.
  const nozzle = (period: DemoPageProps["dim"], fallback: Figure) => {
    const oil = oilAt(period);
    const gas = gasAt(period);
    const reportedGas =
      gas ?? realCard("lng")?.dims[period] ?? realCard("cng")?.dims[period];
    const hasReported = oil != null || reportedGas != null;
    const partial = hasReported && (oil == null || gas == null);
    const label: Label = partial
      ? [
          `${fallback.label[0]}（已上报）`,
          `${fallback.label[1]} (reported grades)`,
        ]
      : fallback.label;
    return figure(
      label,
      "吨",
      hasReported ? (oil ?? 0) + (reportedGas ?? 0) : null,
      fallback,
      oil != null && !reportedGas ? realCard("oil")?.metric_key : undefined,
    );
  };
  const total = nozzle(dim, report("当期累计纯枪"));
  const day = nozzle("d", report("当日纯枪"));
  const gas = report("汽油销量");
  const die = report("柴油销量");
  const lng = report("LNG销量");
  const cng = figure(
    ["CNG", "CNG"],
    "吨",
    realCard("cng")?.dims[dim],
    undefined,
    "cng",
  );
  const gasCombined = gasAt(dim);
  const gasSales =
    gasCombined == null && lng.source === "actual"
      ? lng
      : gasCombined == null && cng.source === "actual"
      ? cng
      : figure(
          gasFuel,
          "吨",
          gasCombined,
          report("加气量"),
          realCard("ng")?.metric_key,
        );
  const mix: Bar[] = [gas, die, gasSales].map((reading, index) => ({
    figure: reading,
    color: colors[index],
  }));
  const salesByGrade = [
    "92#汽油销量",
    "95#汽油销量",
    "98#汽油销量",
    "0#柴油销量",
  ].map(report);
  const lifts = report("累计提枪次数");
  const dailyLifts = report("当日提枪次数");
  const customers = report("油品顾客数");
  const gasBusiness = report("汽油前十大单位客户实收");
  const dieBusiness = report("柴油前十大单位客户实收");

  const discountAt = (period: DemoPageProps["dim"]) =>
    sumFuel(
      realCard("dis_gas")?.dims[period] ?? null,
      realCard("dis_die")?.dims[period] ?? null,
    );
  const discount = discountAt(dim);
  const fuelDiscount = figure(
    report("折扣金额").label,
    "万元",
    discount == null ? null : discount / 10000,
    report("折扣金额"),
  );
  const fuelTonnes =
    total.source === "actual" && oilAt(dim) != null ? total.value : null;
  const perTonne = figure(
    discount != null && fuelTonnes && gasCombined == null
      ? ["吨油折扣（已上报纯枪）", "Discount per reported tonne"]
      : report("吨油折扣").label,
    "元/吨",
    discount != null && fuelTonnes ? discount / fuelTonnes : null,
    report("吨油折扣"),
  );
  const gradeDiscounts = [
    ["gas", "dis_gas", "汽油吨折"],
    ["die", "dis_die", "柴油吨折"],
  ].map(([key, discountKey, name]) => {
    const tonnes = realCard(key)?.dims[dim];
    const amount = realCard(discountKey)?.dims[dim];
    return figure(
      report(name).label,
      "元/吨",
      tonnes && amount != null ? amount / tonnes : null,
      report(name),
      discountKey,
    );
  });
  const fuelStages = ["单品级折扣", "权益级折扣", "支付级折扣"].map(report);

  const budgetRows = (
    [
      ["gas", gasoline, "汽油月预算", "汽油预算完成率"],
      ["die", diesel, "柴油月预算", "柴油预算完成率"],
      ["lng", ["LNG", "LNG"], "LNG月预算", "LNG预算完成率"],
    ] as const
  ).map(([key, label, budgetName, attainmentName]) => {
    const target = report(budgetName);
    const monthly = realCard(key)?.dims.m;
    const attainment = report(attainmentName);
    const rate =
      target.source === "actual" && target.value && monthly != null
        ? figure(
            attainment.label,
            "%",
            (monthly / target.value) * 100,
            undefined,
            key,
          )
        : attainment;
    const sampleRate = catalog.get(attainmentName)?.sample;
    const amount = figure(
      label,
      "吨",
      monthly,
      target.source === "example" && target.value != null && sampleRate != null
        ? sample(label, "吨", (target.value * sampleRate) / 100)
        : undefined,
      key,
    );
    return { label, target, rate, amount };
  });
  const sumActual = (items: Figure[]) =>
    items.every(({ source }) => source === "actual")
      ? items.reduce((sum, { value }) => sum + (value ?? 0), 0)
      : null;
  const monthlyBudget = sumActual(budgetRows.map(({ target }) => target));
  const monthlySales = sumActual(budgetRows.map(({ amount }) => amount));
  const budget = figure(
    report("月度纯枪预算").label,
    "吨",
    monthlyBudget,
    report("月度纯枪预算"),
  );
  const attainment = figure(
    ["预算完成率", "Budget attainment"],
    "%",
    monthlyBudget && monthlySales != null
      ? (monthlySales / monthlyBudget) * 100
      : null,
    report("纯枪月预算完成率"),
  );
  const [year, month, date] = data.asof?.split("-").map(Number) ?? [];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const elapsed = figure(
    ["时序进度", "Elapsed month"],
    "%",
    attainment.source === "actual" && daysInMonth
      ? (date / daysInMonth) * 100
      : null,
    report("时序进度"),
  );
  const progressGap = figure(
    ["超欠进度", "Volume vs. schedule"],
    "吨",
    monthlyBudget != null &&
      monthlySales != null &&
      elapsed.source === "actual" &&
      elapsed.value != null
      ? monthlySales - (monthlyBudget * elapsed.value) / 100
      : null,
    report("超欠进度"),
  );
  const remaining = daysInMonth - date;
  const dailyNeeded = figure(
    report("剩余日均需完成").label,
    "吨",
    monthlyBudget != null && monthlySales != null && remaining > 0
      ? Math.max(0, monthlyBudget - monthlySales) / remaining
      : null,
    attainment.source === "example" ? report("剩余日均需完成") : undefined,
  );
  const nearestLevel = levels
    .slice(levels.indexOf(level) + 1)
    .find((tier) => units.some((unit) => unit.level === tier));
  const children = nearestLevel
    ? units.filter((unit) => unit.level === nearestLevel)
    : [];
  const ranked = (key: string) =>
    children
      .map((unit) => ({
        unit,
        value: unitValue(data, unit.department_id, key),
      }))
      .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));

  const valueLine = (readings: Figure[]) => (
    <span className={styles.valueLine}>
      {readings.map((reading) => (
        <span key={reading.label[0]}>
          {t(reading.label)} {inline(reading)}
        </span>
      ))}
    </span>
  );
  const barRows = (bars: Bar[], withDrill = true) => {
    const max = Math.max(
      1,
      ...bars.map(({ figure }) => Math.abs(figure.value ?? 0)),
    );
    return (
      <div className={styles.barRows}>
        {bars.map(({ figure, color }) => {
          const key = figure.source === "actual" && figure.key;
          const row = (
            <>
              <span>{t(figure.label)}</span>
              <span className={styles.track} aria-hidden>
                <i
                  style={{
                    background: color,
                    width: `${(Math.abs(figure.value ?? 0) / max) * 100}%`,
                  }}
                />
              </span>
              {inline(figure)}
            </>
          );
          return key && withDrill ? (
            <button
              className={styles.barRow}
              key={figure.label[0]}
              type="button"
              onClick={() => onMetric(key)}
            >
              {row}
            </button>
          ) : (
            <div className={styles.barRow} key={figure.label[0]}>
              {row}
            </div>
          );
        })}
      </div>
    );
  };
  const miniBar = (bars: Bar[]) => {
    const valid = bars.filter(
      ({ figure }) => figure.value != null && figure.value > 0,
    );
    const actual = valid.filter(({ figure }) => figure.source === "actual");
    // A single composition only compares real values with real, or sample with sample.
    const selected = actual.length ? actual : valid;
    return (
      <span className={styles.miniBar} aria-hidden>
        {selected.map(({ figure, color }) => (
          <i
            key={figure.label[0]}
            style={{ flexGrow: figure.value!, background: color }}
          />
        ))}
      </span>
    );
  };
  const bars = (figures: Figure[]) =>
    figures.map((figure, index) => ({
      figure,
      color: colors[index % colors.length],
    }));
  const kpi = (
    reading: Figure,
    supporting: Figure[] = [],
    section?: string,
  ) => {
    const key = reading.source === "actual" && reading.key;
    const action = key
      ? () => onMetric(key)
      : section && available(section)
      ? () => onSection(section)
      : undefined;
    const Heading = action ? "button" : "div";
    return (
      <div className={styles.kpi} key={reading.label[0]}>
        <Heading
          className={styles.kpiMain}
          onClick={action}
          type={action ? "button" : undefined}
        >
          <span>
            {t(reading.label)}
            {action && <ChevronRight size={14} aria-hidden />}
          </span>
          <span className={styles.kpiValue}>
            {reading.value == null ? "—" : formatNumber(reading.value)}
            <small>
              {reading.value != null &&
                (zh
                  ? reading.unit
                  : englishUnits[reading.unit] ?? reading.unit)}
            </small>
            {badge(reading)}
          </span>
        </Heading>
        {supporting.length > 0 && valueLine(supporting)}
      </div>
    );
  };
  const panel = (title: Label, body: ReactNode, subtitle?: string) => (
    <section className={styles.panel}>
      <h3>{t(title)}</h3>
      {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      {body}
    </section>
  );
  const rank = (
    key: string,
    title: Label,
    unit: string,
    quick = false,
    shareOf?: number | null,
  ) => {
    if (children.length === 0) return null;
    const rows = ranked(key);
    const max = Math.max(1, ...rows.map(({ value }) => value ?? 0));
    return panel(
      title,
      <div className={quick ? styles.quickGrid : styles.barRows}>
        {(quick ? rows.slice(0, 6) : rows).map(({ unit: child, value }) => (
          <button
            key={child.department_id}
            className={quick ? styles.quickCard : styles.barRow}
            type="button"
            onClick={() => onUnit(child.department_id)}
          >
            <span>
              {child.name}
              <ChevronRight size={14} aria-hidden />
            </span>
            <span className={styles.track} aria-hidden>
              <i style={{ width: `${((value ?? 0) / max) * 100}%` }} />
            </span>
            <span>
              {inline(figure([child.name, child.name], unit, value))}
              {value != null && shareOf != null && shareOf > 0 && (
                <small className={styles.share}>
                  {formatNumber((value / shareOf) * 100)}%
                </small>
              )}
            </span>
          </button>
        ))}
      </div>,
      shareOf && shareOf > 0
        ? zh
          ? "贡献率按当前机构销量计算 · 点击机构查看明细"
          : "Shares use the current unit’s sales · select a unit for details"
        : zh
        ? "点击机构查看下一级经营数据"
        : "Select a unit to open its operating figures",
    );
  };
  const trend = (keys: readonly (readonly [string, Label])[], unit: string) => {
    const points = new Map<string, Record<string, number | string | null>>();
    keys.forEach(([key]) => {
      for (const { date, value } of realCard(key)?.spark ?? []) {
        const point = points.get(date) ?? { date };
        point[key] = value;
        points.set(date, point);
      }
    });
    const rows = Array.from(points.values()).sort((a, b) =>
      String(a.date).localeCompare(String(b.date)),
    );
    if (!rows.some((row) => keys.some(([key]) => row[key] != null)))
      return null;
    return (
      <>
        <div className={styles.legend}>
          {keys
            .filter(([key]) => rows.some((row) => row[key] != null))
            .map(([key, label]) => (
              <button key={key} type="button" onClick={() => onMetric(key)}>
                {t(label)} <ChevronRight size={13} aria-hidden />
              </button>
            ))}
        </div>
        <ResponsiveContainer width="100%" height={206}>
          <LineChart
            data={rows}
            margin={{ left: 2, top: 10, right: 14 }}
            accessibilityLayer
          >
            <CartesianGrid
              vertical={false}
              stroke="#dadee5"
              strokeDasharray="3 4"
            />
            <XAxis
              dataKey="date"
              tickFormatter={(date) => date.slice(5)}
              minTickGap={28}
              tick={{ fill: "var(--oil-muted)", fontSize: 11 }}
            />
            <YAxis
              width={48}
              tick={{ fill: "var(--oil-muted)", fontSize: 11 }}
            />
            <Tooltip
              formatter={(value) =>
                `${formatNumber(Number(value))} ${
                  zh ? unit : englishUnits[unit]
                }`
              }
            />
            {keys.map(([key, label], index) => (
              <Line
                key={key}
                dataKey={key}
                name={t(label)}
                stroke={colors[index]}
                strokeWidth={2}
                dot={rows.length < 3}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </>
    );
  };
  const salesTrend =
    sectionId === "sales"
      ? trend(
          [
            ["gas", gasoline],
            ["die", diesel],
            ["lng", ["LNG", "LNG"]],
          ],
          "吨",
        )
      : null;
  const liftTrend =
    sectionId === "operations"
      ? trend([["guntimes", lifts.label]], "次")
      : null;
  const comparedSales = [gas, die].map((reading, index) => {
    const key = index ? "die" : "gas";
    const card = realCard(key);
    const yoy = report(index ? "柴油同比" : "汽油同比");
    const priorSample =
      reading.source === "example" && reading.value != null && yoy.value != null
        ? sample(
            ["去年同期", "Prior year"],
            "吨",
            reading.value / (1 + yoy.value / 100),
          )
        : undefined;
    return {
      reading,
      prior: figure(
        ["去年同期", "Prior year"],
        "吨",
        dim === "y" ? card?.previous_year : null,
        priorSample,
      ),
    };
  });
  const fillCharts = (
    <div className={styles.split}>
      {fillUpBands.map((rows, index) => (
        <div key={index}>
          <h4>{t(index ? diesel : gasoline)}</h4>
          <div className={styles.barRows}>
            {rows.map(([band, orders, average]) => (
              <div className={styles.barRow} key={band}>
                <span>{band}</span>
                <span className={styles.track} aria-hidden>
                  <i
                    style={{
                      width: `${
                        (orders / Math.max(...rows.map(([, count]) => count))) *
                        100
                      }%`,
                      background: colors[index],
                    }}
                  />
                </span>
                <span>
                  {formatNumber(orders)} {zh ? "笔" : "orders"} ·{" "}
                  {zh ? "均" : "avg"} {average} L
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
  const capacity = (rate: Figure, period: Figure, color: string) => {
    const width = (n: number) => `${Math.min(150, Math.max(0, n)) / 1.5}%`;
    const shown = rate.value ?? 0;
    return (
      <div className={styles.bullet} aria-hidden>
        <i style={{ width: width(shown), backgroundColor: color }} />
        {shown > 100 && (
          <i className={styles.overrun} style={{ width: width(shown - 100) }} />
        )}
        <b />
        {period.value != null && <em style={{ left: width(period.value) }} />}
      </div>
    );
  };
  const reports: Record<(typeof modules)[number]["id"], Figure[]> = {
    sales: [total, day, ...mix.map(({ figure }) => figure)],
    budget: [attainment, budget, elapsed, progressGap],
    discount: [fuelDiscount, perTonne, ...gradeDiscounts],
    customers: [customers, gasBusiness, dieBusiness],
    operations: [
      dailyLifts,
      lifts,
      report("汽油累计提枪"),
      report("柴油累计提枪"),
    ],
    benchmark: [total, gas, die, lifts],
  };
  const moduleHighlights: Record<
    (typeof modules)[number]["id"],
    { readings: Figure[]; detail: Figure[]; bars?: Bar[] }
  > = {
    sales: {
      readings: mix.map(({ figure }) => figure),
      detail: [day],
      bars: mix,
    },
    budget: { readings: [attainment], detail: [budget, progressGap] },
    discount: {
      readings: [fuelDiscount],
      detail: [perTonne],
      bars: bars(fuelStages),
    },
    customers: {
      readings: [customers],
      detail: [report("汽油单位客户数"), report("柴油单位客户数")],
    },
    operations: {
      readings: [dailyLifts, lifts],
      detail: [report("笔均加注升数")],
    },
    benchmark: {
      readings: [figure(["下级单位", "Child units"], "", children.length)],
      detail: [
        oilAt(dim) == null
          ? total
          : figure(benchmarkMetrics[0][1], "吨", oilAt(dim)),
      ],
    },
  };

  if (isOverview) {
    return (
      <div className={styles.page}>
        <section className={styles.keyline}>
          <h2>
            {t(levelLabels[level])} · {zh ? "经营要点" : "Operating highlights"}
          </h2>
          <div>
            <strong>{unitName}</strong>
            {valueLine([total, attainment, progressGap, perTonne])}
          </div>
        </section>
        <div className={styles.kpis}>
          {kpi(total, [day], "sales")}
          {kpi(
            attainment,
            budgetRows.slice(0, 2).map(({ rate }) => rate),
            "budget",
          )}
          {kpi(lifts, [dailyLifts, report("笔均加注升数")], "operations")}
          {kpi(perTonne, gradeDiscounts, "discount")}
        </div>
        <div className={styles.modules}>
          {modules
            .filter(({ id }) => available(id))
            .map(({ id, icon: Icon, color, tint }) => {
              const highlight = moduleHighlights[id];
              return (
                <button
                  className={styles.module}
                  type="button"
                  key={id}
                  onClick={() => onSection(id)}
                >
                  <span className={styles.moduleTitle}>
                    <span
                      className={styles.icon}
                      style={{ color, background: tint }}
                    >
                      <Icon size={17} aria-hidden />
                    </span>
                    <strong>{sectionTitle(id)}</strong>
                    <ArrowRight size={15} aria-hidden />
                  </span>
                  <span className={styles.moduleValues}>
                    {highlight.readings.map((reading) => (
                      <span key={reading.label[0]}>
                        {inline(reading)}
                        <small>{t(reading.label)}</small>
                      </span>
                    ))}
                  </span>
                  {highlight.bars && miniBar(highlight.bars)}
                  {id === "budget" && capacity(attainment, elapsed, colors[4])}
                  {valueLine(highlight.detail)}
                </button>
              );
            })}
        </div>
        {rank(
          "oil",
          ["下级单位 · 销量速览", "Child unit sales at a glance"],
          "吨",
          true,
        )}
      </div>
    );
  }

  if (!currentModule || !available(sectionId)) return null;
  const { id, icon: SectionIcon, color, tint } = currentModule;
  return (
    <div className={styles.page}>
      <header className={styles.chapter}>
        <span className={styles.icon} style={{ color, background: tint }}>
          <SectionIcon size={18} aria-hidden />
        </span>
        <h2>{sectionTitle(id)}</h2>
        <span>{unitName}</span>
      </header>
      <section className={styles.keyline}>
        <h3>{zh ? "经营小结" : "Operating summary"}</h3>
        {valueLine(reports[id].slice(0, 3))}
      </section>
      {id !== "budget" && id !== "benchmark" && (
        <div className={styles.kpis}>
          {reports[id].map((reading) => kpi(reading))}
        </div>
      )}
      {id === "sales" && (
        <>
          <div className={styles.split}>
            {panel(
              ["本期与去年同期", "Current and prior-year sales"],
              comparedSales.map(({ reading, prior }, index) => (
                <div key={reading.label[0]}>
                  <h4>{t(reading.label)}</h4>
                  {barRows([
                    {
                      figure: { ...reading, label: ["本期", "Current"] },
                      color: colors[index],
                    },
                    { figure: prior, color: "#aeb8c7" },
                  ])}
                </div>
              )),
              zh
                ? "实绩同期值按年视图提供 · 吨"
                : "Reported prior-year figures are available in the year view · t",
            )}
            {panel(
              ["汽柴气结构", "Fuel and gas mix"],
              <>
                {miniBar(mix)}
                {barRows(mix)}
              </>,
            )}
          </div>
          {salesTrend &&
            panel(["汽柴气销量趋势", "Daily sales trend"], salesTrend)}
          {level === "station"
            ? panel(
                ["分品号销售明细", "Sales by fuel grade"],
                barRows(bars(salesByGrade)),
              )
            : rank(
                "oil",
                ["下级销量排名与贡献", "Child unit sales ranking"],
                "吨",
                false,
                oilAt(dim),
              )}
        </>
      )}
      {id === "budget" && (
        <>
          {panel(
            ["月度预算分析", "Monthly budget analysis"],
            <>
              <div className={styles.split}>
                {[
                  {
                    label: ["纯枪合计", "Total nozzle sales"] as Label,
                    amount: figure(
                      total.label,
                      "吨",
                      monthlySales,
                      report("当期累计纯枪"),
                    ),
                    target: budget,
                    rate: attainment,
                  },
                  ...budgetRows,
                ].map(({ label, amount, target, rate }, index) => (
                  <div className={styles.gauge} key={label[0]}>
                    <div>
                      <h4>{t(label)}</h4>
                      {inline(rate)}
                    </div>
                    {capacity(
                      rate,
                      rate.source === "actual"
                        ? figure(
                            elapsed.label,
                            "%",
                            date && daysInMonth
                              ? (date / daysInMonth) * 100
                              : null,
                          )
                        : report("时序进度"),
                      colors[(index + 4) % colors.length],
                    )}
                    {valueLine([
                      { ...amount, label: ["月累计", "Month to date"] },
                      { ...target, label: ["月预算", "Monthly budget"] },
                    ])}
                    {rate.source === "actual" && rate.key && (
                      <button type="button" onClick={() => onMetric(rate.key!)}>
                        {zh ? "查看指标" : "View metric"}
                        <ChevronRight size={13} aria-hidden />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {valueLine([progressGap, dailyNeeded])}
            </>,
            zh
              ? "金针为时序进度 · 竖线为 100% · 斜纹为超额完成"
              : "Gold marker shows elapsed time · vertical line marks 100% · stripes show overachievement",
          )}
          {rank(
            "oil",
            ["下级单位 · 销量速览", "Child unit sales at a glance"],
            "吨",
            true,
          )}
        </>
      )}
      {id === "discount" && (
        <div className={styles.split}>
          {panel(
            ["分油品吨折", "Discount per tonne by fuel"],
            barRows(bars(gradeDiscounts)),
          )}
          {panel(
            ["折扣分环节", "Discounts by stage"],
            <>
              {miniBar(bars(fuelStages))}
              {barRows(bars(fuelStages))}
            </>,
          )}
          {level === "station" &&
            panel(
              ["分品号吨折", "Discount per tonne by grade"],
              barRows(
                bars(
                  [
                    "92#汽油吨折",
                    "95#汽油吨折",
                    "98#汽油吨折",
                    "0#柴油吨折",
                  ].map(report),
                ),
              ),
            )}
        </div>
      )}
      {id === "customers" && (
        <>
          {panel(
            ["前十大单位客户实收", "Top 10 business customer receipts"],
            barRows(bars([gasBusiness, dieBusiness])),
            exampleNote,
          )}
          <div className={styles.split}>
            {panel(
              ["支付结构", "Payment mix"],
              barRows(
                bars(
                  ["微信支付实收", "昆仑e享卡实收", "加油卡实收"].map(report),
                ),
              ),
            )}
            {panel(
              ["客单价分布", "Orders by transaction size"],
              <div className={styles.barRows}>
                {orderBands.map(([band, gasoline, diesel]) => (
                  <div
                    className={styles.barRow}
                    key={band}
                    title={
                      zh
                        ? `汽油 ${gasoline} 笔 · 柴油 ${diesel} 笔`
                        : `${gasoline} gasoline · ${diesel} diesel`
                    }
                  >
                    <span>{band}</span>
                    <span className={styles.track} aria-hidden>
                      <i
                        style={{
                          width: `${(gasoline / 5805) * 100}%`,
                          background: colors[0],
                        }}
                      />
                      <i
                        style={{
                          width: `${(diesel / 5805) * 100}%`,
                          background: colors[1],
                        }}
                      />
                    </span>
                    <span>{formatNumber(gasoline + diesel)}</span>
                  </div>
                ))}
              </div>,
              exampleNote,
            )}
          </div>
        </>
      )}
      {id === "operations" && (
        <>
          {liftTrend &&
            panel(["提枪次数趋势", "Daily nozzle lifts"], liftTrend)}
          {rank(
            "guntimes",
            ["下级单位提枪排名", "Child unit nozzle lifts"],
            "次",
          )}
          {panel(
            ["加满阶梯", "Fill-up orders by transaction size"],
            fillCharts,
            exampleNote,
          )}
        </>
      )}
      {id === "benchmark" &&
        (children.length > 1
          ? panel(
              ["对标雷达与指标矩阵", "Benchmark radar and comparison matrix"],
              <Benchmark
                data={data}
                units={ranked("oil").map(({ unit }) => unit)}
                locale={locale}
                onUnit={onUnit}
              />,
              zh
                ? "所选两家单位逐项比较 · 较优值 100 分，较弱值 60 分"
                : "Compare two units · 100 points for the higher value and 60 for the lower value",
            )
          : level === "station"
          ? panel(
              ["站内品号结构", "Station fuel grades"],
              barRows(bars(salesByGrade)),
            )
          : rank("oil", ["下级单位销量", "Child unit sales"], "吨"))}
    </div>
  );
}
