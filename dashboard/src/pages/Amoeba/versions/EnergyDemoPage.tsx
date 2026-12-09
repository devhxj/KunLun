import { useState, type ReactNode } from "react";
import { Drawer } from "antd";
import { ChevronRight, Zap } from "lucide-react";
import type {
  AmoebaBusinessUnit,
  AmoebaOverview,
} from "../../../api/modules/amoeba";
import { isDemoCard } from "../demoFill";
import {
  readBusinessMetric,
  type BusinessMetricReading,
} from "./businessReportReading";
import { energyBusinessReport } from "./energyBusinessReport";
import type { DemoPageProps } from "./demoPageTypes";
import styles from "./EnergyDemoPage.module.less";

// V13 prototype examples for Xianning branch, Xian'an area, and Guihua Road station.
const exampleTrends: Partial<Record<string, [number[], number[]?]>>[] = [
  {
    kwh: [
      [
        8781.5, 8546.5, 7344.6, 7337.4, 7331.7, 7318, 7647.8, 7963.1, 8628.2,
        7685.8, 7839.9, 7529.7, 7704.3, 7475.7, 8148.6, 8032.9, 6855.4, 7545.8,
        7736.1, 7447.3, 7412.7, 8049.9, 8085.5, 7257.4, 7430.6, 7039.8,
      ],
      [
        8639, 8428.3, 7211.9, 7229.4, 7192.5, 7202.1, 7519.9, 7834.4, 8491.5,
        7581.5, 7707.4, 7413.8, 7582.2, 7361, 8005.1, 7912.3, 6747.1, 7422.1,
        7610.5, 7309.5, 7295.5, 7916, 7955.6, 7150.7, 7303.7, 6925.6,
      ],
    ],
    chgrev: [
      [
        2939, 2854, 2467, 2443, 2420, 2449, 2536, 2674, 2854, 2569, 2622, 2520,
        2550, 2488, 2698, 2682, 2264, 2521, 2566, 2482, 2473, 2678, 2746, 2407,
        2481, 2355,
      ],
      [
        2884, 2805, 2415, 2400, 2367, 2403, 2486, 2623, 2800, 2528, 2572, 2475,
        2502, 2445, 2644, 2635, 2222, 2474, 2519, 2429, 2429, 2628, 2694, 2364,
        2432, 2312,
      ],
    ],
    chgfee: [
      [
        0.335, 0.334, 0.336, 0.333, 0.33, 0.335, 0.332, 0.336, 0.331, 0.334,
        0.334, 0.335, 0.331, 0.333, 0.331, 0.334, 0.33, 0.334, 0.332, 0.333,
        0.334, 0.333, 0.34, 0.332, 0.334, 0.335,
      ],
    ],
    payd: [
      [
        148, 140, 125, 126, 129, 124, 134, 154, 162, 126, 134, 129, 129, 124,
        144, 153, 121, 127, 137, 131, 144, 137, 147, 129, 121, 117,
      ],
    ],
    oild: [
      [
        78, 70, 60, 64, 65, 62, 60, 69, 72, 62, 67, 66, 68, 63, 68, 64, 60, 61,
        60, 66, 58, 67, 77, 55, 58, 63,
      ],
    ],
    chggp: [
      [
        1605, 1569, 1363, 1313, 1333, 1350, 1391, 1434, 1623, 1395, 1398, 1380,
        1428, 1360, 1442, 1460, 1251, 1332, 1408, 1345, 1341, 1474, 1506, 1295,
        1309, 1286,
      ],
    ],
  },
  {
    kwh: [
      [
        2808.4, 2553.4, 2303.4, 2330.2, 2285.8, 2201.2, 2439.2, 2532.3, 3020.6,
        2527.1, 2491, 2280.4, 2446.6, 2415.8, 2478.2, 2349, 2069.3, 2628.2,
        2614.6, 2144.3, 2392.4, 2646, 2381.9, 2367, 2335.5, 2330.1,
      ],
      [
        2801.9, 2566.2, 2314.9, 2341.7, 2285.9, 2213.2, 2440.5, 2535.9, 3022.4,
        2531.2, 2481.1, 2286.2, 2446.6, 2410.9, 2482.5, 2351.6, 2070.2, 2623.2,
        2605.2, 2146.6, 2401.1, 2639.9, 2389.3, 2358.6, 2346.1, 2327.5,
      ],
    ],
    chgrev: [
      [
        938, 841, 754, 780, 741, 726, 812, 846, 981, 829, 832, 746, 793, 816,
        828, 786, 674, 857, 861, 726, 777, 860, 803, 781, 768, 781,
      ],
      [
        937, 846, 760, 786, 743, 731, 814, 848, 983, 832, 830, 751, 796, 816,
        831, 788, 675, 857, 860, 728, 782, 860, 807, 779, 774, 782,
      ],
    ],
    chgfee: [
      [
        0.334, 0.329, 0.327, 0.335, 0.324, 0.33, 0.333, 0.334, 0.325, 0.328,
        0.334, 0.327, 0.324, 0.338, 0.334, 0.335, 0.326, 0.326, 0.329, 0.339,
        0.325, 0.325, 0.337, 0.33, 0.329, 0.335,
      ],
    ],
    payd: [
      [
        45, 39, 39, 37, 37, 29, 48, 49, 54, 41, 39, 34, 41, 34, 52, 47, 38, 41,
        55, 43, 49, 37, 38, 42, 34, 43,
      ],
    ],
    oild: [
      [
        26, 22, 22, 24, 20, 20, 21, 23, 22, 21, 21, 23, 20, 22, 20, 22, 18, 26,
        21, 22, 21, 18, 25, 17, 19, 22,
      ],
    ],
    chggp: [
      [
        542, 494, 450, 445, 414, 408, 460, 499, 590, 469, 453, 441, 475, 462,
        464, 443, 402, 477, 486, 438, 448, 521, 468, 443, 445, 447,
      ],
    ],
  },
  {
    kwh: [
      [
        2019.1, 1660.3, 1498.3, 1517.3, 1592.7, 1422.3, 1688.3, 1731.9, 2089.5,
        1723.6, 1829.3, 1535.8, 1705.7, 1730.4, 1687.8, 1613.2, 1434.5, 1879.6,
        1910.6, 1473.4, 1586.5, 1902.3, 1591.3, 1729, 1529, 1648.9,
      ],
      [
        1953.8, 1606.6, 1449.8, 1468.2, 1541.2, 1376.3, 1633.7, 1675.9, 2021.9,
        1667.8, 1770.1, 1486.1, 1650.5, 1674.4, 1633.2, 1561, 1388.1, 1818.8,
        1848.8, 1425.7, 1535.2, 1840.8, 1539.8, 1673.1, 1479.5, 1595.6,
      ],
    ],
    chgrev: [
      [
        665, 536, 467, 489, 501, 455, 549, 567, 664, 547, 599, 477, 526, 571,
        550, 532, 459, 594, 610, 489, 493, 603, 520, 564, 478, 538,
      ],
      [
        643, 519, 452, 473, 485, 440, 531, 549, 643, 529, 580, 462, 509, 553,
        532, 515, 444, 575, 590, 473, 477, 583, 503, 546, 463, 521,
      ],
    ],
    chgfee: [
      [
        0.329, 0.323, 0.312, 0.323, 0.315, 0.32, 0.325, 0.327, 0.318, 0.318,
        0.327, 0.311, 0.308, 0.33, 0.326, 0.33, 0.32, 0.316, 0.319, 0.332,
        0.311, 0.317, 0.327, 0.326, 0.313, 0.326,
      ],
    ],
    payd: [
      [
        31, 23, 26, 21, 22, 18, 34, 36, 34, 26, 25, 21, 25, 23, 36, 32, 29, 24,
        40, 28, 31, 26, 25, 33, 21, 32,
      ],
    ],
    oild: [
      [
        19, 12, 15, 16, 12, 12, 15, 15, 14, 13, 16, 15, 13, 17, 12, 14, 12, 19,
        15, 16, 12, 13, 16, 12, 11, 17,
      ],
    ],
    chggp: [
      [
        386, 318, 285, 277, 281, 253, 305, 329, 406, 312, 325, 294, 315, 321,
        297, 299, 277, 328, 335, 292, 292, 364, 295, 316, 267, 313,
      ],
    ],
  },
];

type ExampleUnit = [
  name: string,
  area: string,
  isArea: boolean,
  stations: number,
  selfOperated: number,
  fast: number,
  slow: number,
  kwh: number,
  revenue: number,
  paymentDiscount: number,
  fuelDiscount: number,
  grossProfit: number,
  volumeBudget: number,
  revenueBudget: number,
  volumeYoY: number | null,
  revenueYoY: number | null,
];

const exampleUnits: ExampleUnit[] = [
  [
    "咸安片区",
    "咸安",
    true,
    2,
    2,
    12,
    6,
    63371.9,
    20937,
    1085,
    558,
    12084,
    67174,
    22503,
    -0.1,
    -0.3,
  ],
  [
    "赤壁片区",
    "赤壁",
    true,
    2,
    1,
    14,
    2,
    62672.8,
    20958,
    1099,
    495,
    10710,
    66433,
    22255,
    2,
    2.9,
  ],
  [
    "嘉鱼片区",
    "嘉鱼",
    true,
    1,
    1,
    6,
    0,
    27103.9,
    9167,
    480,
    246,
    5355,
    28730,
    9625,
    7.2,
    7.2,
  ],
  [
    "崇通片区",
    "崇通",
    true,
    2,
    1,
    8,
    2,
    32261.2,
    11127,
    591,
    264,
    5551,
    34197,
    11456,
    1.7,
    1.9,
  ],
  [
    "通山片区",
    "通山",
    true,
    1,
    1,
    4,
    2,
    14766.4,
    4549,
    237,
    120,
    2691,
    15652,
    5244,
    -2.2,
    -2.2,
  ],
  [
    "咸宁桂花路加油加气站",
    "咸安",
    false,
    1,
    1,
    8,
    4,
    43730.6,
    14043,
    722,
    373,
    8082,
    46354,
    14833,
    3.3,
    3.3,
  ],
  [
    "咸宁银泉大道加油站",
    "咸安",
    false,
    1,
    1,
    4,
    2,
    19641.3,
    6894,
    363,
    185,
    4002,
    20820,
    7287,
    -6.9,
    -7,
  ],
  [
    "赤壁瑞阳大道加油站",
    "赤壁",
    false,
    1,
    1,
    8,
    0,
    36220.1,
    10868,
    583,
    307,
    6248,
    38393,
    11518,
    -3.5,
    -3.5,
  ],
  [
    "赤壁斋公岭加油站",
    "赤壁",
    false,
    1,
    0,
    6,
    2,
    26452.7,
    10090,
    516,
    188,
    4462,
    28040,
    10655,
    10.8,
    10.8,
  ],
  [
    "嘉鱼鱼岳加油站",
    "嘉鱼",
    false,
    1,
    1,
    6,
    0,
    27103.9,
    9167,
    480,
    246,
    5355,
    28730,
    9768,
    7.2,
    7.2,
  ],
  [
    "崇阳天城加油站",
    "崇通",
    false,
    1,
    0,
    4,
    2,
    16781.9,
    6002,
    322,
    123,
    2605,
    17789,
    6404,
    8,
    7.9,
  ],
  [
    "通城银山广场加油站",
    "崇通",
    false,
    1,
    1,
    4,
    0,
    15479.3,
    5125,
    269,
    141,
    2946,
    16408,
    5415,
    -4.4,
    -4.4,
  ],
  [
    "通山通羊加油站",
    "通山",
    false,
    1,
    1,
    4,
    2,
    14766.4,
    4549,
    237,
    120,
    2691,
    15652,
    4852,
    -2.2,
    -2.2,
  ],
];

const colors = {
  green: "#0E9F6E",
  deep: "#0B7A55",
  light: "#3CC98E",
  gold: "#C9820F",
  blue: "#2F6FB5",
  purple: "#7B61A9",
  red: "#C8102E",
  gray: "#9CA3AF",
};
const contributionColors = [
  colors.deep,
  colors.blue,
  colors.gold,
  colors.purple,
  colors.red,
];
const modules = [
  ["assets", "🔌", "设备与站数", "Equipment and station counts"],
  ["charging-volume", "⚡", "充电量分析", "Charging volume analysis"],
  ["service-fees", "💰", "服务费分析", "Service fee analysis"],
  ["discount-profit", "☑", "折扣与毛利", "Discounts and gross profit"],
] as const;

type Reading = BusinessMetricReading;
type Locale = DemoPageProps["locale"];
type Format =
  | "count"
  | "gunCount"
  | "stationCount"
  | "perGun"
  | "energy"
  | "money"
  | "discount"
  | "rate"
  | "delta"
  | "fee"
  | "raw";
type Indicator = {
  label: string;
  reading: Reading;
  format?: Format;
  color?: string;
};
type Kpi = Indicator & {
  parts?: Indicator[];
  note?: string;
  details: Indicator[];
  trend?: string;
};
type UnitRow = {
  name: string;
  area?: string;
  id?: number;
  values: Record<string, Reading>;
};
type Trend = {
  dates: string[];
  current: (number | null)[];
  prior?: number[];
  example: boolean;
};

const missing: Reading = { value: null, source: "missing" };
const observed = (value: number | null | undefined, key?: string): Reading =>
  value == null || !Number.isFinite(value)
    ? missing
    : { value, key, source: "actual" };
const example = (value: number | null): Reading =>
  value == null || !Number.isFinite(value)
    ? missing
    : { value, source: "example" };

function calculate(
  left: Reading,
  right: Reading,
  operation: (a: number, b: number) => number,
): Reading {
  if (left.value == null || right.value == null || left.source !== right.source)
    return missing;
  const value = operation(left.value, right.value);
  return Number.isFinite(value) ? { value, source: left.source } : missing;
}

function formatEnergy(
  value: number | null | undefined,
  format: Format,
  locale: Locale,
) {
  if (value == null || !Number.isFinite(value)) return "—";
  const scale =
    format === "energy" || format === "money" || format === "discount"
      ? 10000
      : 1;
  const precision =
    format === "fee"
      ? 3
      : format === "discount"
      ? 2
      : ["count", "gunCount", "stationCount", "perGun"].includes(format)
      ? 0
      : 1;
  const number = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en", {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
    signDisplay: format === "delta" ? "exceptZero" : "auto",
  }).format(value / scale);
  return format === "rate" || format === "delta" ? number + "%" : number;
}

function formatUnit(format: Format, locale: Locale) {
  if (format === "gunCount") return locale === "zh" ? "枪" : "guns";
  if (format === "stationCount") return locale === "zh" ? "座" : "stations";
  if (format === "perGun") return locale === "zh" ? "kWh/枪·日" : "kWh/gun/day";
  if (format === "energy") return locale === "zh" ? "万kWh" : "×10k kWh";
  if (format === "money" || format === "discount")
    return locale === "zh" ? "万元" : "×10k CNY";
  if (format === "fee") return locale === "zh" ? "元/kWh" : "CNY/kWh";
  return "";
}

function ExampleTag({ locale }: { locale: Locale }) {
  return (
    <small className={styles.example} data-source="example">
      {locale === "zh" ? "示例" : "Example"}
    </small>
  );
}

function ReadingValue({
  indicator,
  locale,
  showUnit = true,
}: {
  indicator: Indicator;
  locale: Locale;
  showUnit?: boolean;
}) {
  const { reading, format = "count" } = indicator;
  const unit = reading.value != null && showUnit && formatUnit(format, locale);
  return (
    <span className={styles.reading}>
      <span>{formatEnergy(reading.value, format, locale)}</span>
      {unit && <small className={styles.unit}>{unit}</small>}
      {reading.source === "example" && <ExampleTag locale={locale} />}
    </span>
  );
}

function MetricCard({
  card,
  locale,
  onOpen,
}: {
  card: Kpi;
  locale: Locale;
  onOpen: () => void;
}) {
  return (
    <button type="button" className={styles.kpi} onClick={onOpen}>
      <span className={styles.kpiHeading}>
        <span>{card.label}</span>
        <small className={styles.go}>
          {locale === "zh" ? "穿透 ›" : "Details ›"}
        </small>
      </span>
      <strong className={styles.value}>
        <ReadingValue indicator={card} locale={locale} />
      </strong>
      {card.parts && (
        <span className={styles.parts}>
          {card.parts.map((part) => (
            <span className={styles.part} key={part.label}>
              <i style={{ background: part.color ?? colors.deep }} />
              <ReadingValue indicator={part} locale={locale} />
              <small>{part.label}</small>
            </span>
          ))}
        </span>
      )}
      {card.note && <small className={styles.note}>{card.note}</small>}
    </button>
  );
}

function Composition({
  parts,
  locale,
  onPart,
}: {
  parts: Indicator[];
  locale: Locale;
  onPart?: (index: number) => void;
}) {
  const total = parts.reduce(
    (sum, { reading }) => sum + Math.max(reading.value ?? 0, 0),
    0,
  );
  if (!total) return null;
  return (
    <span className={styles.composition}>
      {parts.map(({ label, reading, color, format }, index) => {
        if (reading.value == null || reading.value <= 0) return null;
        const suffix =
          reading.source === "example"
            ? locale === "zh"
              ? "（示例）"
              : " (example)"
            : "";
        const title = `${label} · ${formatEnergy(
          reading.value,
          format ?? "count",
          locale,
        )}${suffix}`;
        const style = {
          flexGrow: reading.value / total,
          background: color ?? colors.green,
        };
        return onPart ? (
          <button
            key={label}
            type="button"
            title={title}
            aria-label={title}
            style={style}
            onClick={() => onPart(index)}
          />
        ) : (
          <span key={label} title={title} style={style} />
        );
      })}
    </span>
  );
}

function TrendChart({
  title,
  name,
  trend,
  format,
  color,
  locale,
}: {
  title?: string;
  name: string;
  trend: Trend;
  format: Format;
  color: string;
  locale: Locale;
}) {
  const values = [...trend.current, ...(trend.prior ?? [])].filter(
    (value): value is number => value != null,
  );
  const width = 504;
  const height = 84;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || Math.abs(high) * 0.1 || 1;
  const x = (index: number) =>
    9 + (index * (width - 18)) / Math.max(trend.current.length - 1, 1);
  const y = (value: number) => 15 + ((high - value) * (height - 24)) / span;
  const path = (series: (number | null)[]) =>
    series
      .map((value, index) =>
        value == null
          ? ""
          : `${index && series[index - 1] != null ? "L" : "M"}${x(index)},${y(
              value,
            )}`,
      )
      .join(" ");
  const step = Math.max(1, Math.ceil(trend.current.length / 7));
  return (
    <figure className={styles.trend}>
      <figcaption className={styles.panelHeading}>
        <span>{title ?? name}</span>
        {trend.example && <ExampleTag locale={locale} />}
      </figcaption>
      {values.length > 0 ? (
        <>
          <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={name}>
            {trend.prior && (
              <path
                d={path(trend.prior)}
                stroke={colors.gray}
                strokeWidth="1.4"
                strokeDasharray="4 3"
                fill="none"
              />
            )}
            <path
              d={path(trend.current)}
              stroke={color}
              strokeWidth="2"
              strokeLinejoin="round"
              fill="none"
            />
            {trend.current.map((value, index) => {
              const last = index === trend.current.length - 1;
              if (value == null || (index % step && !last)) return null;
              const date = trend.dates[index];
              return (
                <g key={date}>
                  <title>
                    {date + " · " + formatEnergy(value, "raw", locale)}
                  </title>
                  <circle cx={x(index)} cy={y(value)} r="2.25" fill={color} />
                  <text
                    x={x(index)}
                    y={y(value) - 5}
                    textAnchor={last ? "end" : index ? "middle" : "start"}
                    fill={color}
                  >
                    {formatEnergy(value, format, locale)}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className={styles.chartDates}>
            <span>{trend.dates[0]}</span>
            {trend.prior && (
              <span>
                {locale === "zh" ? "— 本期　┄ 同期" : "— Current　┄ Prior year"}
              </span>
            )}
            <span>{trend.dates.at(-1)}</span>
          </div>
        </>
      ) : (
        <p className={styles.empty}>
          {locale === "zh" ? "暂无趋势数据" : "No trend data"}
        </p>
      )}
    </figure>
  );
}

const exampleProgress = 26 / 30;
const exampleDates = Array.from(
  { length: 26 },
  (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`,
);
const numberRatio = (a: number, b: number) => (b > 0 ? a / b : NaN);
const percentRatio = (a: number, b: number) => numberRatio(a, b) * 100;
const exampleProgressGap = (a: number, b: number) => a - b * exampleProgress;

function exampleUnitRow(unit: ExampleUnit): UnitRow {
  const [
    name,
    area,
    ,
    stations,
    selfOperated,
    fast,
    slow,
    kwh,
    revenue,
    paymentDiscount,
    fuelDiscount,
    grossProfit,
    volumeBudget,
    revenueBudget,
    volumeYoY,
    revenueYoY,
  ] = unit;
  const values = {
    stations,
    selfOperated,
    fast,
    slow,
    guns: fast + slow,
    kwh,
    revenue,
    paymentDiscount,
    fuelDiscount,
    grossProfit,
    volumeBudget,
    revenueBudget,
    volumeYoY,
    revenueYoY,
    gunAverage: numberRatio(kwh, 26 * (fast + slow)),
    fee: numberRatio(revenue, kwh),
    margin: percentRatio(grossProfit, revenue),
    volumeRate: percentRatio(kwh, volumeBudget),
    revenueRate: percentRatio(revenue, revenueBudget),
    volumeGap: exampleProgressGap(kwh, volumeBudget),
  };
  return {
    name,
    area: area + "片区",
    values: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, example(value)]),
    ),
  };
}

function liveUnitRow(
  unit: AmoebaBusinessUnit,
  units: AmoebaBusinessUnit[],
  data: AmoebaOverview,
): UnitRow {
  const source =
    data.unit_values?.[unit.department_id] ??
    data.comparison?.rows.find(
      (row) => row.department_id === unit.department_id,
    )?.values ??
    {};
  const metric = (key: string) => observed(source[key]);
  const kwh = metric("kwh");
  const revenue = metric("chgrev");
  const grossProfit = metric("chggp");
  return {
    name: unit.name,
    id: unit.department_id,
    area: units.find(
      (parent) =>
        parent.department_id === unit.parent_id && parent.level === "area",
    )?.name,
    values: {
      kwh,
      revenue,
      grossProfit,
      paymentDiscount: metric("payd"),
      fuelDiscount: metric("oild"),
      guns: metric("chgguns"),
      gunAverage: metric("chgpergun"),
      fee:
        source.chgfee != null
          ? metric("chgfee")
          : calculate(revenue, kwh, numberRatio),
      margin: calculate(grossProfit, revenue, percentRatio),
    },
  };
}

function hasUnitData(row: UnitRow) {
  return Object.values(row.values).some(({ value }) => value != null);
}

function isExampleUnit(row: UnitRow) {
  return Object.values(row.values).some(({ source }) => source === "example");
}

type Column = {
  key: string;
  label: string;
  format?: Format;
  text?: (row: UnitRow) => ReactNode;
};

function UnitTable({
  title,
  rows,
  columns,
  locale,
  onRow,
}: {
  title: string;
  rows: UnitRow[];
  columns: Column[];
  locale: Locale;
  onRow: (row: UnitRow) => void;
}) {
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelHeading}>{title}</h3>
      <div className={styles.tableScroll}>
        <table>
          <thead>
            <tr>
              <th scope="col">{locale === "zh" ? "单位" : "Unit"}</th>
              {columns.map(({ key, label }) => (
                <th scope="col" key={key}>
                  {label}
                </th>
              ))}
              <th
                scope="col"
                aria-label={locale === "zh" ? "查看明细" : "View details"}
              />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id ?? row.name} onClick={() => onRow(row)}>
                <th scope="row">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRow(row);
                    }}
                  >
                    {row.name}
                  </button>
                  {isExampleUnit(row) && <ExampleTag locale={locale} />}
                </th>
                {columns.map(({ key, label, format, text }) => (
                  <td key={key}>
                    {text ? (
                      text(row)
                    ) : (
                      <ReadingValue
                        indicator={{
                          label,
                          reading: row.values[key] ?? missing,
                          format,
                        }}
                        locale={locale}
                        showUnit={false}
                      />
                    )}
                  </td>
                ))}
                <td>
                  <ChevronRight size={13} aria-hidden />
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={columns.length + 2} className={styles.empty}>
                  {locale === "zh"
                    ? "暂无下级单位数据"
                    : "No data for child units"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function EnergyDemoPage(props: DemoPageProps) {
  const {
    data,
    dim,
    level,
    locale,
    sectionId,
    availableSections,
    unitName,
    units,
    onUnit,
    onSection,
    onMetric,
  } = props;
  const [drawer, setDrawer] = useState<Kpi | UnitRow>();
  const t = (zh: string, en: string) => (locale === "zh" ? zh : en);
  const overview = sectionId === "overview";
  const assets = sectionId === "assets";
  const volume = sectionId === "charging-volume";
  const service = sectionId === "service-fees";
  const report = energyBusinessReport.find(({ id }) => id === sectionId);
  const labelLocale = locale === "zh" ? 0 : 1;
  const sampleLevel = level === "station" ? 2 : level === "area" ? 1 : 0;
  const find = (section: string, label: string, key?: string) => {
    const metric = energyBusinessReport
      .find(({ id }) => id === section)
      ?.metrics.find(
        (metric) =>
          metric.label[0] === label &&
          (!metric.levels || metric.levels.includes(level)),
      );
    if (!metric) return missing;
    return readBusinessMetric(key ? { ...metric, key } : metric, data, dim);
  };
  const top = (label: string, key?: string) => find("overview", label, key);
  const equipment = (label: string) => find("assets", label);
  const charge = (label: string) => find("charging-volume", label);
  const fees = (label: string) => find("service-fees", label);
  const discount = (label: string, key?: string) =>
    find("discount-profit", label, key);
  const liveCard = (key: string) =>
    isDemoCard(data.metrics[key]) ? undefined : data.metrics[key];
  const kwh = top("当期累计充电量");
  const revenue = top("当期累计充电服务费");
  const fee = top("度电服务费");
  const gunAverage = top("日均单枪充电量", "chgpergun");
  const grossProfit = top("充电毛利", "chggp");
  const guns = top("在运充电枪数");
  const stations = equipment("充电站数");
  const dayKwh = charge("当日充电量");
  const dayRevenue = fees("当日充电服务费");
  const dayFee = fees("当日度电服务费");
  const volumeBudget = charge("充电量月预算");
  const volumeRate = charge("充电量月预算完成率");
  const revenueBudget = fees("服务费月预算");
  const revenueRate = fees("服务费月预算完成率");
  const paymentDiscount = discount("充电支付折扣", "payd");
  const fuelDiscount = discount("充电油惠折扣", "oild");
  const actualDiscounts = [paymentDiscount, fuelDiscount].some(
    ({ source }) => source === "actual",
  );
  const totalDiscount = actualDiscounts
    ? calculate(
        paymentDiscount,
        fuelDiscount,
        (payment, fuel) => payment + fuel,
      )
    : discount("充电折扣合计");
  const netRevenue =
    revenue.source === "actual" || actualDiscounts
      ? calculate(
          revenue,
          totalDiscount,
          (amount, deductions) => amount - deductions,
        )
      : discount("净服务费");
  const perKwhDiscount = actualDiscounts
    ? calculate(totalDiscount, kwh, numberRatio)
    : discount("度电折扣");
  const discountShare = actualDiscounts
    ? calculate(totalDiscount, revenue, percentRatio)
    : discount("折扣占服务费比例");
  const margin =
    grossProfit.source === "actual" || revenue.source === "actual"
      ? calculate(grossProfit, revenue, percentRatio)
      : discount("充电毛利率");
  const fast = equipment("快充枪数");
  const slow = equipment("慢充枪数");
  const selfOperated = equipment("自营充电站数");
  const partnerOperated = equipment("他营充电站数");
  const ownGuns = equipment("自营枪数");
  const summaryDate = data.asof;
  const [year, month, date] = summaryDate?.split("-").map(Number) ?? [];
  const monthDays = summaryDate
    ? new Date(Date.UTC(year, month, 0)).getUTCDate()
    : 0;
  const monthProgress = monthDays ? date / monthDays : null;
  const monthReading = (key: string) => observed(liveCard(key)?.dims.m);
  const gap = (key: string, budget: Reading, sample: Reading) => {
    if (budget.source === "actual")
      return monthProgress == null
        ? missing
        : calculate(
            monthReading(key),
            budget,
            (value, goal) => value - goal * monthProgress,
          );
    return budget.source === "example" ? sample : missing;
  };
  const volumeGap = gap("kwh", volumeBudget, charge("充电量超欠进度"));
  const revenueGap = gap("chgrev", revenueBudget, fees("服务费超欠进度"));
  const remaining =
    volumeBudget.source === "actual"
      ? calculate(volumeBudget, monthReading("kwh"), (goal, value) =>
          monthDays > date
            ? Math.max(0, goal - value) / (monthDays - date)
            : NaN,
        )
      : volumeBudget.source === "example"
      ? charge("剩余日均需完成充电量")
      : missing;
  const yoy = (key: string, reading: Reading, fallback: Reading) =>
    reading.source === "actual"
      ? observed(dim === "y" ? liveCard(key)?.comparisons?.y : null)
      : reading.source === "example"
      ? fallback
      : missing;
  const volumeYoY = yoy("kwh", kwh, charge("充电量同比"));
  const revenueYoY = yoy("chgrev", revenue, fees("充电服务费同比"));
  const average = (reading: Reading, fallback: Reading) =>
    reading.source === "example"
      ? fallback
      : calculate(reading, observed(data.period_days), numberRatio);
  const averageVolume = average(kwh, charge("日均充电量"));
  const averageRevenue = average(revenue, fees("日均充电服务费"));

  const trend = (key: string, reference = true): Trend => {
    const card = liveCard(key);
    if (card?.spark.some(({ value }) => value != null)) {
      return {
        current: card.spark.map(({ value }) => value),
        dates: card.spark.map(({ date }) => date),
        example: false,
      };
    }
    const sample =
      reference && !data.supported_metric_keys?.includes(key) && !card
        ? exampleTrends[sampleLevel][key]
        : undefined;
    return sample
      ? {
          current: sample[0],
          prior: sample[1],
          dates: exampleDates,
          example: true,
        }
      : { current: [], dates: [], example: false };
  };

  const item = (
    label: string,
    reading: Reading,
    format: Format = "count",
    color?: string,
  ): Indicator => ({ label, reading, format, color });
  const day = t("当日", "Reporting day");
  const annualChange = t("同比", "YoY");
  const hierarchy = ["province", "branch", "area", "station"] as const;
  const lowerLevels = hierarchy.slice(hierarchy.indexOf(level) + 1);
  const byLevel = lowerLevels.find((child) =>
    units.some((unit) => unit.level === child),
  );
  const visibleRows = units
    .filter((unit) => unit.level === byLevel)
    .map((unit) => liveUnitRow(unit, units, data));
  const visibleStations = units
    .filter((unit) => unit.level === "station")
    .map((unit) => liveUnitRow(unit, units, data));
  const normalizedArea = unitName.replace(
    /(?:阿米巴（片区）|片区|阿米巴)$/u,
    "",
  );
  const referenceArea = exampleUnits.some((row) => row[1] === normalizedArea)
    ? normalizedArea
    : "咸安";
  const referenceUnits = exampleUnits.filter((row) =>
    level === "area" ? !row[2] && row[1] === referenceArea : row[2],
  );
  const hasLiveCharging =
    [kwh, revenue, guns, grossProfit, paymentDiscount, fuelDiscount].some(
      ({ source }) => source === "actual",
    ) ||
    visibleRows.some(hasUnitData) ||
    visibleStations.some(hasUnitData);
  const useLiveUnits =
    hasLiveCharging ||
    ["kwh", "chgrev", "chgguns", "chggp"].some(
      (key) => data.supported_metric_keys?.includes(key),
    );
  const stationAbsent =
    level === "station" &&
    guns.source === "actual" &&
    guns.value === 0 &&
    [kwh, revenue].every(
      ({ source, value }) => source !== "actual" || value === 0,
    );
  const rows =
    level === "station"
      ? []
      : useLiveUnits
      ? visibleRows
      : referenceUnits.map(exampleUnitRow);
  const stationRows =
    level === "station"
      ? hasLiveCharging
        ? [
            {
              name: unitName,
              values: {
                guns,
                gunAverage,
                kwh,
                revenue,
                grossProfit,
                fee,
                stations,
                selfOperated,
                fast,
                slow,
                volumeYoY,
                volumeRate,
              },
            },
          ]
        : exampleUnits
            .filter(
              (row) =>
                !row[2] &&
                row[0] ===
                  (exampleUnits.some((candidate) => candidate[0] === unitName)
                    ? unitName
                    : "咸宁桂花路加油加气站"),
            )
            .map(exampleUnitRow)
      : useLiveUnits
      ? visibleStations.filter(
          (row) =>
            hasUnitData(row) &&
            (row.values.guns.value !== 0 || (row.values.kwh.value ?? 0) > 0),
        )
      : exampleUnits
          .filter(
            (row) => !row[2] && (level !== "area" || row[1] === referenceArea),
          )
          .map(exampleUnitRow);
  const sorted = (key: string) =>
    [...rows].sort(
      (a, b) =>
        (b.values[key]?.value ?? -Infinity) -
        (a.values[key]?.value ?? -Infinity),
    );
  const contribution = sorted("kwh").filter(
    (row) => (row.values.kwh.value ?? 0) > 0,
  );
  const goUnit = (row: UnitRow) =>
    row.id == null ? setDrawer(row) : onUnit(row.id);

  const kwhItem = item(
    overview
      ? t("累计充电量", "Charging energy")
      : t("当期累计充电量", "Period charging energy"),
    kwh,
    "energy",
  );
  const revenueItem = item(
    t("充电服务费", "Charging service revenue"),
    revenue,
    "money",
    colors.gold,
  );
  const feeItem = item(t("度电服务费", "Service fee per kWh"), fee, "fee");
  const averageGunItem = item(
    t("日均单枪充电量", "Daily energy per gun"),
    gunAverage,
    "perGun",
  );
  const profitItem = item(
    t("充电毛利", "Charging gross profit"),
    grossProfit,
    "money",
  );
  const gunsItem = item(
    assets
      ? t("充电枪数", "Charging guns")
      : t("在运枪数", "Active charging guns"),
    guns,
    "gunCount",
  );
  const stationsItem = item(
    t("充电站数", "Charging stations"),
    stations,
    "stationCount",
  );
  const dayKwhItem = item(day, dayKwh, "energy", colors.light);
  const dayRevenueItem = item(day, dayRevenue, "money", colors.gold);
  const dayFeeItem = item(day, dayFee, "fee");
  const volumeYoYItem = item(
    annualChange,
    volumeYoY,
    "delta",
    (volumeYoY.value ?? 0) < 0 ? colors.red : colors.deep,
  );
  const revenueYoYItem = item(annualChange, revenueYoY, "delta", colors.gold);
  const volumeBudgetItem = item(
    t("月预算", "Monthly budget"),
    volumeBudget,
    "energy",
    colors.blue,
  );
  const revenueBudgetItem = item(
    t("月预算", "Monthly budget"),
    revenueBudget,
    "money",
  );
  const volumeRateItem = item(
    t("月预算完成率", "Monthly budget attainment"),
    volumeRate,
    "rate",
  );
  const revenueRateItem = item(
    t("月预算完成率", "Monthly budget attainment"),
    revenueRate,
    "rate",
  );
  const volumeGapItem = item(
    (volumeGap.value ?? 0) >= 0
      ? t("超进度", "Ahead of schedule")
      : t("欠进度", "Behind schedule"),
    {
      ...volumeGap,
      value: volumeGap.value == null ? null : Math.abs(volumeGap.value),
    },
    "energy",
  );
  const revenueGapItem = item(
    t("超欠进度", "Budget progress variance"),
    revenueGap,
    "money",
  );
  const fastItem = item(t("快充", "Fast"), fast, "count", colors.deep);
  const slowItem = item(t("慢充", "Slow"), slow, "count", colors.gray);
  const ownGunItem = item(
    t("自营枪", "Self-operated guns"),
    ownGuns,
    "count",
    colors.blue,
  );
  const ownItem = item(t("自营", "Self-operated"), selfOperated);
  const partnerItem = item(
    t("他营", "Partner-operated"),
    partnerOperated,
    "count",
    colors.gray,
  );
  const dailyVolumeItem = item(
    t("日均充电量", "Average daily energy"),
    averageVolume,
    "energy",
  );
  const dailyRevenueItem = item(
    t("日均服务费", "Average daily revenue"),
    averageRevenue,
    "money",
  );
  const marginItem = item(t("毛利率", "Gross margin"), margin, "rate");
  const paymentItem = item(
    t("充电支付折扣", "Payment discounts"),
    paymentDiscount,
    "discount",
    colors.blue,
  );
  const fuelItem = item(
    t("充电油惠折扣", "Fuel-linked discounts"),
    fuelDiscount,
    "discount",
    colors.gold,
  );
  const discountItem = item(
    t("折扣合计", "Total discounts"),
    totalDiscount,
    "money",
  );
  const netItem = item(
    t("净服务费", "Net service revenue"),
    netRevenue,
    "money",
  );
  const distributionItem = item(
    t("度电折扣", "Discount per kWh"),
    perKwhDiscount,
    "fee",
  );
  const shareItem = item(
    t("占服务费", "Share of service revenue"),
    discountShare,
    "rate",
  );
  const operatingItem = item(
    t("运营天数", "Operating days"),
    kwh.source === "actual" ? missing : charge("运营天数"),
  );
  const remainingItem = item(
    t("剩余日均需完成", "Daily energy required"),
    remaining,
    "energy",
  );
  const discountBasis = (reading: Reading, basis: Reading, key: string) => {
    const sample = exampleTrends[sampleLevel][key];
    return reading.source === "example" && sample
      ? example(sample[0].reduce((sum, value) => sum + value, 0))
      : basis;
  };
  const discountParts = (reading: Reading) => [
    item(
      shareItem.label,
      calculate(
        reading,
        discountBasis(reading, revenue, "chgrev"),
        percentRatio,
      ),
      "rate",
    ),
    item(
      distributionItem.label,
      calculate(reading, discountBasis(reading, kwh, "kwh"), numberRatio),
      "fee",
    ),
  ];
  const volumeKpi: Kpi = {
    ...kwhItem,
    trend: "kwh",
    parts: overview ? [dayKwhItem, volumeYoYItem] : [volumeYoYItem],
    details: [
      dayKwhItem,
      dailyVolumeItem,
      volumeYoYItem,
      volumeBudgetItem,
      volumeRateItem,
      averageGunItem,
    ],
  };
  const revenueKpi: Kpi = {
    ...revenueItem,
    trend: "chgrev",
    parts: overview ? [dayRevenueItem] : [revenueYoYItem],
    details: [
      dailyRevenueItem,
      revenueYoYItem,
      revenueBudgetItem,
      revenueRateItem,
      feeItem,
    ],
  };
  const feeKpi: Kpi = {
    ...feeItem,
    trend: "chgfee",
    parts: overview ? [dayFeeItem] : undefined,
    note: t("服务费 ÷ 充电量", "Service revenue ÷ charging energy"),
    details: [revenueItem, kwhItem, dayFeeItem],
  };
  const gunKpi: Kpi = {
    ...averageGunItem,
    trend: "kwh",
    details: [operatingItem, gunsItem, dayKwhItem],
    note: t("充电量 ÷（运营天数 × 枪数）", "Energy ÷ (operating days × guns)"),
  };
  const grossKpi: Kpi = {
    ...profitItem,
    trend: "chggp",
    parts: [marginItem],
    details: [marginItem, netItem],
    note: t(
      "按财务看板口径，他营站按分成后计入",
      "Finance dashboard basis, after revenue sharing for partner stations",
    ),
  };
  const assetsKpi: Kpi = {
    ...stationsItem,
    parts: [ownItem, partnerItem],
    details: [ownItem, partnerItem, gunsItem, fastItem, slowItem],
    note: t(
      "当日在运口径，含综合能源站",
      "Active on the reporting day, including integrated energy stations",
    ),
  };
  const gunsKpi: Kpi = {
    ...gunsItem,
    parts: assets ? [fastItem, slowItem, ownGunItem] : [fastItem, slowItem],
    details: [
      stationsItem,
      ownItem,
      partnerItem,
      fastItem,
      slowItem,
      ownGunItem,
    ],
  };
  const cards: Kpi[] = overview
    ? [
        {
          ...volumeKpi,
          parts: [dayKwhItem, volumeYoYItem, volumeBudgetItem, volumeRateItem],
        },
        {
          ...revenueKpi,
          parts: [
            dayRevenueItem,
            revenueRateItem,
            item(
              t("日环比", "DoD"),
              observed(liveCard("chgrev")?.comparisons?.d),
              "delta",
            ),
          ],
        },
        feeKpi,
        { ...gunKpi, parts: [gunsItem] },
        grossKpi,
        { ...gunsKpi, parts: [...gunsKpi.parts!, stationsItem] },
      ]
    : assets
    ? [assetsKpi, gunsKpi]
    : volume
    ? [
        {
          ...volumeKpi,
          parts: [volumeYoYItem, dailyVolumeItem, operatingItem],
        },
        {
          ...volumeRateItem,
          parts: [volumeBudgetItem, volumeGapItem],
          details: [volumeBudgetItem, kwhItem, volumeGapItem, remainingItem],
          trend: "kwh",
        },
        { ...gunKpi, parts: [gunsItem] },
      ]
    : service
    ? [
        { ...revenueKpi, parts: [revenueYoYItem, dailyRevenueItem] },
        {
          ...revenueRateItem,
          parts: [revenueGapItem],
          details: [revenueBudgetItem, revenueItem, revenueGapItem],
          trend: "chgrev",
        },
        feeKpi,
        grossKpi,
      ]
    : [
        {
          ...paymentItem,
          parts: discountParts(paymentDiscount),
          details: discountParts(paymentDiscount),
          trend: "payd",
        },
        {
          ...fuelItem,
          parts: discountParts(fuelDiscount),
          details: discountParts(fuelDiscount),
          trend: "oild",
        },
        {
          ...discountItem,
          parts: [distributionItem, netItem],
          details: [paymentItem, fuelItem, distributionItem, shareItem],
        },
        { ...grossKpi, parts: [marginItem, netItem] },
      ];

  const chart = (
    title: string,
    name: string,
    key: string,
    format: Format,
    color: string,
  ) => (
    <TrendChart
      key={key}
      title={title}
      name={name}
      trend={trend(key)}
      format={format}
      color={color}
      locale={locale}
    />
  );
  const panel = (className: string, children: ReactNode) => (
    <div className={className}>{children}</div>
  );
  const childLabel =
    byLevel === "branch"
      ? t("分公司", "Branch")
      : byLevel === "station"
      ? t("站点", "Station")
      : t("片区", "Area");
  const referenceLabel =
    level === "area" ? t("站点", "Station") : t("片区", "Area");
  const rankingLevel = useLiveUnits ? childLabel : referenceLabel;
  const tableColumn = (
    key: string,
    zh: string,
    en: string,
    format: Format = "count",
  ): Column => ({ key, label: t(zh, en), format });
  const volumeCol = tableColumn(
    "kwh",
    "累计充电量（万kWh）",
    "Charging energy (×10k kWh)",
    "energy",
  );
  const gunsCol = tableColumn("guns", "枪数", "Guns");
  const volumeRateCol = tableColumn(
    "volumeRate",
    "完成率",
    "Attainment",
    "rate",
  );
  const feeCol = tableColumn(
    "fee",
    "度电服务费（元/kWh）",
    "Service fee (CNY/kWh)",
    "fee",
  );
  const volumeCols = [
    volumeCol,
    tableColumn(
      "volumeBudget",
      "月预算（万kWh）",
      "Budget (×10k kWh)",
      "energy",
    ),
    volumeRateCol,
    tableColumn(
      "volumeGap",
      "超欠进度（万kWh）",
      "Progress variance (×10k kWh)",
      "energy",
    ),
    tableColumn("volumeYoY", "同比", "YoY", "delta"),
    gunsCol,
  ];
  const serviceCols = [
    tableColumn(
      "revenue",
      "累计服务费（万元）",
      "Service revenue (×10k CNY)",
      "money",
    ),
    tableColumn(
      "revenueBudget",
      "月预算（万元）",
      "Budget (×10k CNY)",
      "money",
    ),
    tableColumn("revenueRate", "完成率", "Attainment", "rate"),
    feeCol,
    tableColumn("revenueYoY", "同比", "YoY", "delta"),
  ];
  const discountCols = [
    tableColumn(
      "paymentDiscount",
      "支付折扣（万元）",
      "Payment discounts (×10k CNY)",
      "discount",
    ),
    tableColumn(
      "fuelDiscount",
      "油惠折扣（万元）",
      "Fuel-linked discounts (×10k CNY)",
      "discount",
    ),
    tableColumn(
      "grossProfit",
      "充电毛利（万元）",
      "Gross profit (×10k CNY)",
      "money",
    ),
    tableColumn("margin", "毛利率", "Gross margin", "rate"),
  ];
  const assetCols = [
    {
      key: "area",
      label: t("片区", "Area"),
      text: (row: UnitRow) => row.area ?? "—",
    },
    {
      key: "ownership",
      label: t("经营方式", "Operation"),
      text: (row: UnitRow) =>
        row.values.selfOperated?.value == null
          ? "—"
          : row.values.selfOperated.value === 1
          ? ownItem.label
          : partnerItem.label,
    },
    tableColumn("fast", "快充枪", "Fast"),
    tableColumn("slow", "慢充枪", "Slow"),
    gunsCol,
    volumeCol,
    tableColumn("gunAverage", "日均单枪（kWh）", "Daily kWh per gun"),
    {
      ...volumeRateCol,
      label: t("充电量预算完成", "Energy budget attainment"),
    },
  ];
  const allSections = modules.filter(
    ([id]) => !availableSections || availableSections.includes(id),
  );
  const canOpenVolume = allSections.some(([id]) => id === "charging-volume");
  const cardContent = {
    assets: {
      values: [stationsItem, gunsItem],
      details: [fastItem, slowItem],
      parts: [fastItem, slowItem],
    },
    "charging-volume": {
      values: [kwhItem],
      details: [dailyVolumeItem, averageGunItem],
      parts: contribution.map((row, index) =>
        item(
          row.name,
          row.values.kwh,
          "energy",
          contributionColors[index % contributionColors.length],
        ),
      ),
    },
    "service-fees": {
      values: [revenueItem],
      details: [feeItem, profitItem],
      parts: [],
    },
    "discount-profit": {
      values: [discountItem],
      details: [paymentItem, fuelItem],
      parts: [paymentItem, fuelItem],
    },
  };
  const headerNotes: Record<string, string> = {
    assets: t(
      "站数分自营与他营 · 枪数分快充与慢充",
      "Station ownership and fast or slow charging guns",
    ),
    "charging-volume": t(
      "当期累计与同比 · 月预算进度 · 日均单枪充电量",
      "Period and year-over-year energy, monthly budget and daily energy per gun",
    ),
    "service-fees": t(
      "服务费累计与同比 · 月预算进度 · 度电服务费",
      "Period and year-over-year revenue, monthly budget and fee per kWh",
    ),
    "discount-profit": t(
      "支付折扣与油惠折扣取自场站充电日报 · 毛利采用财务口径",
      "Discounts from the daily station report and gross profit on the finance dashboard basis",
    ),
  };
  const compact = (entry: Indicator) => (
    <span key={entry.label} className={styles.compact}>
      {entry.label} <ReadingValue indicator={entry} locale={locale} />
    </span>
  );
  if (!report) return null;
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <span className={styles.icon}>
          <Zap size={14} fill="currentColor" aria-hidden />
        </span>
        <h2>
          {overview
            ? t("新能源业务 · 经营综述", "New energy · Operating overview")
            : assets
            ? t("设备与站数 · 明细", "Equipment and station details")
            : report.title[labelLocale]}
        </h2>
        <span>
          {stationAbsent
            ? unitName
            : overview
            ? [
                hasLiveCharging
                  ? summaryDate
                  : t(
                      "2026-11-01 至 11-26（示例）",
                      "Nov 1–26, 2026 (example)",
                    ),
                unitName,
              ]
                .filter(Boolean)
                .join(" · ")
            : headerNotes[sectionId]}
        </span>
      </header>
      {stationAbsent ? (
        <div className={styles.emptyStation}>
          <Zap size={32} aria-hidden />
          <h3>
            {t(
              "该站暂无在运充电设施",
              "This station has no active charging equipment",
            )}
          </h3>
          <p>
            {t(
              "切换到上级单位可查看辖区充电站运营情况。",
              "Select a parent unit to view charging operations in the area.",
            )}
          </p>
        </div>
      ) : (
        <>
          <div className={styles.summary}>
            <b>{unitName}</b>
            {[
              kwhItem,
              volumeYoYItem,
              volumeRateItem,
              volumeGapItem,
              feeItem,
              averageGunItem,
              profitItem,
            ]
              .filter(({ reading }) => reading.value != null)
              .map(compact)}
          </div>
          <div className={styles.kpis}>
            {cards.map((card) => (
              <MetricCard
                key={card.label}
                card={card}
                locale={locale}
                onOpen={() =>
                  card.reading.key
                    ? onMetric(card.reading.key)
                    : setDrawer(card)
                }
              />
            ))}
          </div>
          {overview ? (
            <>
              <div className={styles.modules}>
                {allSections.map(([id, icon, zh, en]) => {
                  const content = cardContent[id];
                  return (
                    <div className={styles.module} key={id} data-section={id}>
                      <button
                        type="button"
                        className={styles.moduleHeading}
                        onClick={() => onSection(id)}
                      >
                        <b>
                          <span aria-hidden>{icon} · </span>
                          {t(zh, en)}
                        </b>
                        <small className={styles.go}>
                          {t("点击穿透 ›", "View details ›")}
                        </small>
                      </button>
                      <span className={styles.moduleValues}>
                        {content.values.map((entry) => (
                          <strong key={entry.label}>
                            <ReadingValue indicator={entry} locale={locale} />
                          </strong>
                        ))}
                        <span>{content.details.map(compact)}</span>
                      </span>
                      <Composition
                        parts={content.parts}
                        locale={locale}
                        onPart={
                          id === "charging-volume"
                            ? (index) => goUnit(contribution[index])
                            : undefined
                        }
                      />
                    </div>
                  );
                })}
              </div>
              {rows.length > 1 && (
                <section className={styles.quickPanel}>
                  <div className={styles.quickHeading}>
                    <h3>
                      {!useLiveUnits && level !== "area"
                        ? t("五大片区", "Five areas")
                        : rankingLevel}{" "}
                      · {t("充电量速览", "Charging energy at a glance")}
                    </h3>
                    {!useLiveUnits && <ExampleTag locale={locale} />}
                    {canOpenVolume && (
                      <button
                        type="button"
                        onClick={() => onSection("charging-volume")}
                      >
                        {t("进入充电量模块 →", "Charging volume analysis →")}
                      </button>
                    )}
                  </div>
                  <div className={styles.quickGrid}>
                    {sorted("kwh").map((row) => {
                      const first = contribution[0]?.values.kwh.value ?? 0;
                      const width =
                        first > 0
                          ? ((row.values.kwh.value ?? 0) / first) * 100
                          : 0;
                      const progress =
                        row.id == null ? exampleProgress : monthProgress;
                      const rate = row.values.volumeRate ?? missing;
                      return (
                        <button
                          type="button"
                          className={styles.quickCard}
                          key={row.id ?? row.name}
                          data-ahead={
                            rate.value != null && progress != null
                              ? rate.value >= progress * 100
                              : undefined
                          }
                          onClick={() => goUnit(row)}
                        >
                          <span className={styles.quickTop}>
                            <b>{row.name}</b>
                            <strong>
                              <ReadingValue
                                indicator={item(
                                  "",
                                  row.values.kwh ?? missing,
                                  "energy",
                                )}
                                locale={locale}
                              />
                            </strong>
                          </span>
                          {compact(item(t("预算", "Budget"), rate, "rate"))}
                          <span className={styles.progress} aria-hidden>
                            <i style={{ width: `${width}%` }} />
                          </span>
                          <span className={styles.quickBottom}>
                            {compact(
                              item(
                                t("枪数", "Guns"),
                                row.values.guns ?? missing,
                              ),
                            )}
                            {row.values.stations &&
                              compact(
                                item(
                                  t("站数", "Stations"),
                                  row.values.stations,
                                ),
                              )}
                            {compact(
                              item(
                                annualChange,
                                row.values.volumeYoY ?? missing,
                                "delta",
                              ),
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
              <small className={styles.footnote}>
                {t(
                  "场站充电日报统计 · 设备出入网查询",
                  "Daily station charging report · Equipment register",
                )}
              </small>
            </>
          ) : assets ? (
            <>
              <UnitTable
                title={
                  t("站点设备明细", "Station equipment details") +
                  `（${stationRows.length}${t(" 座", " stations")}）`
                }
                columns={assetCols}
                rows={stationRows}
                locale={locale}
                onRow={goUnit}
              />
              <section className={styles.panel}>
                <h3 className={styles.panelHeading}>
                  {t("取数口径", "Data definitions")}
                </h3>
                <p className={styles.definitions}>
                  {t(
                    "站数和枪数取自加管 3.0 充电设备出入网查询，预算取自预算系统。日均单枪充电量按充电量除以运营天数和枪数计算，剔除无销量天数。",
                    "Station and gun counts come from the equipment register. Budgets come from the budget system. Daily energy per gun divides energy by operating days and guns, excluding days without sales.",
                  )}
                </p>
              </section>
            </>
          ) : (
            <>
              {volume ? (
                <>
                  {panel(
                    styles.panel,
                    chart(
                      t(
                        "连日充电量走势（万kWh）",
                        "Daily charging energy (×10k kWh)",
                      ),
                      kwhItem.label,
                      "kwh",
                      "energy",
                      colors.green,
                    ),
                  )}
                  {panel(
                    styles.panel,
                    chart(
                      t(
                        "连日度电服务费（元/kWh）",
                        "Daily service fee (CNY/kWh)",
                      ),
                      feeItem.label,
                      "chgfee",
                      "fee",
                      colors.gold,
                    ),
                  )}
                </>
              ) : service ? (
                panel(
                  styles.panel,
                  chart(
                    t(
                      "连日服务费走势（万元）",
                      "Daily service revenue (×10k CNY)",
                    ),
                    revenueItem.label,
                    "chgrev",
                    "money",
                    colors.gold,
                  ),
                )
              ) : (
                <>
                  {panel(
                    styles.panel,
                    <>
                      <h3 className={styles.panelHeading}>
                        {t(
                          "连日折扣投放（万元 · 支付 vs 油惠）",
                          "Daily discounts (×10k CNY · payment vs fuel-linked)",
                        )}
                      </h3>
                      {chart(
                        paymentItem.label,
                        paymentItem.label,
                        "payd",
                        "discount",
                        colors.blue,
                      )}
                      {chart(
                        fuelItem.label,
                        fuelItem.label,
                        "oild",
                        "discount",
                        colors.gold,
                      )}
                    </>,
                  )}
                  {panel(
                    styles.panel,
                    chart(
                      t(
                        "连日充电毛利（万元）",
                        "Daily charging gross profit (×10k CNY)",
                      ),
                      profitItem.label,
                      "chggp",
                      "money",
                      colors.green,
                    ),
                  )}
                </>
              )}
              {level !== "station" && (
                <UnitTable
                  locale={locale}
                  onRow={goUnit}
                  title={
                    rankingLevel +
                    " · " +
                    (volume
                      ? t(
                          "充电量预算完成率排行",
                          "Energy budget attainment ranking",
                        )
                      : service
                      ? t("服务费排行", "Service revenue ranking")
                      : t(
                          "折扣与毛利排行",
                          "Discount and gross profit ranking",
                        ))
                  }
                  rows={sorted(
                    volume ? "volumeRate" : service ? "revenue" : "grossProfit",
                  )}
                  columns={
                    volume ? volumeCols : service ? serviceCols : discountCols
                  }
                />
              )}
            </>
          )}
        </>
      )}
      {drawer && (
        <Drawer
          open
          title={"details" in drawer ? drawer.label : drawer.name}
          width={500}
          onClose={() => setDrawer(undefined)}
        >
          <div className={styles.drawer}>
            {"details" in drawer ? (
              <>
                <strong className={styles.value}>
                  <ReadingValue indicator={drawer} locale={locale} />
                </strong>
                <dl>
                  {drawer.details.map((entry) => (
                    <div key={entry.label}>
                      <dt>{entry.label}</dt>
                      <dd>
                        <ReadingValue indicator={entry} locale={locale} />
                      </dd>
                    </div>
                  ))}
                </dl>
                {drawer.trend && (
                  <TrendChart
                    name={drawer.label}
                    trend={trend(
                      drawer.trend,
                      drawer.reading.source !== "actual",
                    )}
                    format={
                      drawer.trend === "kwh"
                        ? "energy"
                        : drawer.trend === "chgfee"
                        ? "fee"
                        : "money"
                    }
                    color={drawer.color ?? colors.green}
                    locale={locale}
                  />
                )}
              </>
            ) : (
              <>
                {isExampleUnit(drawer) && <ExampleTag locale={locale} />}
                <dl>
                  {[
                    kwhItem,
                    revenueItem,
                    feeItem,
                    profitItem,
                    gunsItem,
                    stationsItem,
                    volumeYoYItem,
                    volumeRateItem,
                  ].map((entry, i) => (
                    <div key={entry.label}>
                      <dt>{entry.label}</dt>
                      <dd>
                        <ReadingValue
                          indicator={{
                            ...entry,
                            reading:
                              drawer.values[
                                [
                                  "kwh",
                                  "revenue",
                                  "fee",
                                  "grossProfit",
                                  "guns",
                                  "stations",
                                  "volumeYoY",
                                  "volumeRate",
                                ][i]
                              ] ?? missing,
                          }}
                          locale={locale}
                        />
                      </dd>
                    </div>
                  ))}
                </dl>
                {exampleUnits
                  .filter((row) => !row[2] && row[1] + "片区" === drawer.name)
                  .map(exampleUnitRow)
                  .map((row) => (
                    <button
                      type="button"
                      className={styles.drill}
                      key={row.name}
                      onClick={() => setDrawer(row)}
                    >
                      <span>{row.name}</span>
                      <ReadingValue
                        indicator={item("", row.values.kwh, "energy")}
                        locale={locale}
                      />
                      <ChevronRight size={14} aria-hidden />
                    </button>
                  ))}
              </>
            )}
          </div>
        </Drawer>
      )}
    </section>
  );
}
