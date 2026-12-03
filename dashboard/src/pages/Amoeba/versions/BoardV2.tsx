import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, Dropdown, Modal } from "antd";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChartLine,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  EllipsisVertical,
  Gauge,
  Layers,
  Minus,
  Printer,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  formatBudgetPct,
  formatDelta,
  formatMetricValue,
  MetricDrawer,
  BoardPeriodPicker,
  useBoardPeriod,
  OrganizationPicker,
  PumpjackLoader,
  SectionIcon,
  SharedBoardView,
  TrendExplorer,
  useBoardLocale,
  useBoardOverview,
  useBusinessHierarchy,
  useSharedBoards,
  useEmployeeRanking,
  useBoardTree,
  MetricIcon,
  isDemoCard,
  toneOf,
  toneStyle,
  withDemoFill,
  type AmoebaBusinessUnit,
  type AmoebaDim,
  type AmoebaMetricCard,
  type AmoebaOverview,
} from "@kunlun/board";

type Level = AmoebaBusinessUnit["level"];
type Locale = "zh" | "en";
const levels: Level[] = ["province", "branch", "area", "station"];
const periods: AmoebaDim[] = ["d", "m", "y"];
const labels = {
  zh: {
    province: "省公司",
    branch: "分公司",
    area: "片区",
    station: "站点",
    range: "自定义区间",
    rangeTrend: "区间走势",
    d: "当日",
    m: "当月",
    y: "当年",
    scope: "我的经营范围",
    select: "切换机构",
    period: "统计周期",
    topics: "经营专题",
    title: "湖北销售三级看板",
    jumpTopic: "跳转到页签",
    previousTopic: "上一页",
    nextTopic: "下一页",
    core: "总览",
    operatingSummary: "运营小结",
    coreMetrics: "核心指标",
    oil: "油品",
    nonoil: "非油",
    energy: "新能源",
    finance: "财务",
    pay: "即时薪酬",
    compare: "对比",
    top: "前 10",
    ranks: "辖内经营排名",
    trend: "近七日走势",
    details: "本站指标明细",
    value: "实绩",
    reference: "对照",
    change: { range: "较上个等长区间", d: "较上日", m: "预算达成", y: "同比" },
    noUnits: "当前范围暂无已设置业务层级的机构。",
    noMetrics: "当前范围暂无经营实绩。",
    noRank: "该指标在此范围暂无可排名的实绩。",
    retry: "重试",
    failed: "数据加载失败",
    shared: "其他业务看板",
    metricPath: "指标路径",
    parts: "指标构成",
    drivers: "相关经营指标",
    gross: "毛利来源",
    allocation: "按承担业务",
    linkedDetail: "走势与分站明细",
    viewMetric: "点击指标查看构成、走势和辖内排名",
    metric: "当前指标",
    refresh: "刷新数据",
    print: "打印当前视图",
    employee: "本月员工绩效前五",
    unavailable: "数据源尚未提供员工绩效明细。",
    noPay: "本月没有员工绩效记录。",
    upload: "我的看板",
    leaveTitle: "离开三级看板？",
    leaveMessage: "确认后将前往个人看板中心。",
    leave: "前往",
    cancel: "取消",
    restricted: "当前仅显示账号可见的经营机构。",
    discMix: "九项折扣构成",
    offerItem: "折扣项目",
    offerRule: "口径",
    offerShare: "占比",
    offerExampleShare: "示例占比",
    offerExampleTotal: "示例折扣合计",
    offerTotal: "折扣合计",
    offerReported: "已报折扣小计",
    offerIncomplete: "仅显示已提供的折扣项目。",
    offerMismatch: "项目合计与折扣总额不一致。",
    reported: "实绩",
    budgetRail: "预算",
    demo: "示例",
    demoHint: "数据源尚未提供该指标，此处为示例占位值。",
    demoNoRank: "该指标为示例数据，接入真实数据后显示分站排名。",
    sections: {
      core: "核心指标",
      category: "分类销量",
      profit: "效益构成",
      ops: "经营指标",
      pay: "即时薪酬",
      discount: "折扣构成",
    } as Record<string, string>,
  },
  en: {
    province: "Province",
    branch: "Branch",
    area: "Area",
    station: "Station",
    range: "Date range",
    rangeTrend: "Period trend",
    d: "Day",
    m: "Month",
    y: "Year",
    scope: "My reporting scope",
    select: "Switch organization",
    period: "Reporting period",
    topics: "Topics",
    title: "Hubei Sales Three-Level Dashboard",
    jumpTopic: "Jump to tab",
    previousTopic: "Previous tab",
    nextTopic: "Next tab",
    core: "Overview",
    operatingSummary: "Operating summary",
    coreMetrics: "Key metrics",
    oil: "Fuel",
    nonoil: "Non-fuel",
    energy: "New energy",
    finance: "Finance",
    pay: "Real-time pay",
    compare: "comparison",
    top: "top 10",
    ranks: "Unit rankings",
    trend: "Last seven days",
    details: "Station metric detail",
    value: "Actual",
    reference: "Comparison",
    change: {
      range: "vs previous equal period",
      d: "vs previous day",
      m: "of budget",
      y: "year over year",
    },
    noUnits: "No business units are configured in your scope.",
    noMetrics: "No actuals in this scope.",
    noRank: "No reported values to rank for this metric.",
    retry: "Retry",
    failed: "Could not load data",
    shared: "Other business dashboards",
    metricPath: "Metric path",
    parts: "Components",
    drivers: "Related operating metrics",
    gross: "Sources of gross profit",
    allocation: "By funding business",
    linkedDetail: "Trend and station detail",
    viewMetric: "Select a metric to see its breakdown, trend and unit rankings",
    metric: "Selected metric",
    refresh: "Refresh data",
    print: "Print current view",
    employee: "Monthly employee pay · Top five",
    unavailable: "The source does not supply employee pay details.",
    noPay: "No employee payouts this month.",
    upload: "My dashboards",
    leaveTitle: "Leave this dashboard?",
    leaveMessage: "Continue to your personal dashboard center.",
    leave: "Continue",
    cancel: "Cancel",
    restricted: "Showing the organizations available to your account.",
    discMix: "Discount breakdown",
    offerItem: "Discount item",
    offerRule: "Basis",
    offerShare: "Share",
    offerExampleShare: "Example share",
    offerExampleTotal: "Example discount total",
    offerTotal: "Total discounts",
    offerReported: "Reported discount subtotal",
    offerIncomplete: "Only available discount items are shown.",
    offerMismatch: "The item sum differs from the reported total.",
    reported: "Reported",
    budgetRail: "Budget",
    demo: "Example",
    demoHint:
      "The source does not supply this metric yet; the figure is an example.",
    demoNoRank:
      "Example figures; unit rankings appear once the source serves this metric.",
    sections: {
      core: "Key metrics",
      category: "Sales by category",
      profit: "Gross profit",
      ops: "Operating metrics",
      pay: "Real-time pay",
      discount: "Discount breakdown",
    } as Record<string, string>,
  },
};

// A group describes the business relationship. Operating drivers can have different units.
const metricLinks: Record<
  string,
  Partial<Record<"parts" | "drivers" | "gross" | "allocation", string[]>>
> = {
  oil: { parts: ["gas", "die"], drivers: ["guntimes", "gunvol", "lossrate"] },
  gas: { drivers: ["eff", "dis_gas"] },
  die: { drivers: ["cardratio", "dis_die"] },
  ng: { parts: ["lng", "cng"], drivers: ["nggp"] },
  kwh: { drivers: ["chgpergun", "chgfee", "chggp"] },
  rev: {
    drivers: [
      "nonoilgp",
      "gprate",
      "conv",
      "noncust",
      "tonnonoil",
      "invdays",
      "deadsku",
    ],
  },
  profit: { gross: ["gasgp", "nonoilgp", "neogp"] },
  neogp: { parts: ["nggp", "chggp"] },
  gasgp: { drivers: ["oil", "dis_gas", "dis_die"] },
  nonoilgp: { drivers: ["gprate", "tonnonoilgp"] },
  pay: { parts: ["oilPay", "nonPay"] },
  oilPay: { drivers: ["oil"] },
  nonPay: { drivers: ["nonoilgp"] },
  dis: {
    allocation: ["dis_gas", "dis_die", "dis_non"],
    drivers: ["dis_onoff"],
  },
};

const styles = `
.amoeba-v2 {container-type:inline-size; display:flex; flex-direction:column; height:100%; box-sizing:border-box; width:100%; max-width:1420px; margin-inline:auto; padding:4px clamp(12px,2vw,20px) 0; color:var(--board-ink); font-variant-numeric:tabular-nums}
.amoeba-v2 h1,.amoeba-v2 h2,.amoeba-v2 h3,.amoeba-v2 p {margin:0}
.amoeba-v2 h1 {font-size:clamp(23px,2.4vw,34px);font-weight:700;line-height:1.2;letter-spacing:-.025em}
.amoeba-v2 h2 {font-size:17px;font-weight:650}.amoeba-v2 h3 {font-size:14px}
.amoeba-v2 .mast,.amoeba-v2 .controls,.amoeba-v2 .path,.amoeba-v2 .section-head {display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.amoeba-v2 .mast,.amoeba-v2 .section-head {justify-content:space-between}
.amoeba-v2 .board-header {flex:none}
.amoeba-v2 .board-content {flex:1;min-height:0;overflow:auto;padding-bottom:44px}
.amoeba-v2 .shared-content {display:flex;flex-direction:column;overflow:hidden;padding:0}
.amoeba-v2 .shared-content > [role=tabpanel] {display:flex;flex:1;flex-direction:column;min-height:0;min-width:0}
.amoeba-v2 .shared-content iframe {flex:1;min-height:0;width:100%;height:100%;box-sizing:border-box}
.amoeba-v2 .overview {display:grid;gap:14px;padding:2px 1px 0}
.amoeba-v2 .overview-lead {display:grid;grid-template-columns:auto 1fr;align-items:center;gap:22px;padding:15px 20px;background:linear-gradient(100deg,var(--board-brand-soft),var(--board-card) 46%);border:1px solid var(--board-line);border-inline-start:4px solid var(--board-brand);border-radius:12px;box-shadow:var(--board-shadow)}
.amoeba-v2 .overview-lead header {display:grid;gap:3px;border-inline-end:1px solid var(--board-brand-line);padding-inline-end:22px}
.amoeba-v2 .overview-lead h2 {display:flex;align-items:center;gap:7px;color:var(--board-brand);font-size:15px}
.amoeba-v2 .overview-lead h2 > svg {flex:none}
.amoeba-v2 .overview-lead time {font-size:12px;white-space:nowrap}
.amoeba-v2 .overview-lead p {font-size:15px;line-height:1.8;text-wrap:pretty;color:var(--board-ink-2)}
.amoeba-v2 .overview-lead strong {color:var(--board-ink);font-weight:650}
.amoeba-v2 .overview-lead .lead-rise {color:var(--board-up);font-weight:650}
.amoeba-v2 .overview-lead .lead-fall {color:var(--board-down);font-weight:650}

/* --- key metrics: value, change pill, sparkline, budget rail ------------- */
.amoeba-v2 .overview-kpis h2,.amoeba-v2 .overview-chart-panel > h2 {display:flex;align-items:center;gap:7px;margin:0 0 9px;font-size:15px}
.amoeba-v2 :is(.overview-kpis,.overview-chart-panel) h2 > svg {flex:none;color:var(--board-brand)}
.amoeba-v2 .overview-kpi-grid {display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px}
.amoeba-v2 .overview-kpi {position:relative;min-width:0;display:grid;align-content:start;gap:7px;padding:13px 14px 11px;overflow:hidden;text-align:start;font:inherit;color:var(--board-ink);background:var(--board-card);border:1px solid var(--board-line);border-radius:11px;box-shadow:var(--board-shadow);cursor:pointer;transition:border-color .16s,box-shadow .16s,transform .16s}
.amoeba-v2 .overview-kpi::before {content:"";position:absolute;inset-inline:0;top:0;height:3px;background:var(--tone)}
.amoeba-v2 .overview-kpi:is(:hover,:focus-visible) {border-color:var(--tone);box-shadow:0 5px 16px rgba(120,84,40,.11);transform:translateY(-1px)}
.amoeba-v2 .overview-kpi:focus-visible {outline:2px solid var(--board-brand);outline-offset:-2px}
.amoeba-v2 .overview-kpi-name {display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;line-height:1.4;color:var(--board-ink-2)}
.amoeba-v2 .overview-kpi-name > .kpi-label {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v2 .overview-kpi-name > svg:last-child {margin-inline-start:auto;flex:none;color:var(--board-hint)}
.amoeba-v2 .overview-kpi-value {display:flex;align-items:baseline;flex-wrap:wrap;gap:4px;font-size:clamp(19px,2cqw,27px);line-height:1.1;font-weight:650;letter-spacing:-.04em}
.amoeba-v2 .overview-kpi-value small {font-size:12px;font-weight:500;letter-spacing:0;color:var(--board-muted)}
.amoeba-v2 .change-pill {display:inline-flex;align-items:center;gap:3px;align-self:start;padding:2px 7px;border-radius:999px;font-size:12px;font-weight:600;line-height:1.5;white-space:nowrap}
.amoeba-v2 .change-pill > svg {flex:none}
.amoeba-v2 .change-pill.rise {color:#9c2222;background:#fcebeb}
.amoeba-v2 .change-pill.fall {color:#0b5f4a;background:#e1f5ee}
.amoeba-v2 .change-pill.flat {color:var(--board-muted);background:var(--board-track)}
.amoeba-v2 .change-pill small {font-weight:500;opacity:.78}
[data-theme=dark] .amoeba-v2 .change-pill.rise {color:#f6a9a2;background:#3d2020}
[data-theme=dark] .amoeba-v2 .change-pill.fall {color:#7fd8bb;background:#17352c}
.amoeba-v2 .kpi-spark {height:30px;margin:1px -2px -1px}
.amoeba-v2 .kpi-budget {display:flex;align-items:center;gap:6px;font-size:11px;color:var(--board-muted);white-space:nowrap}
.amoeba-v2 .kpi-budget-rail {position:relative;flex:1;min-width:0;height:4px;border-radius:2px;background:var(--board-track);overflow:hidden}
.amoeba-v2 .kpi-budget-rail > i {position:absolute;inset-block:0;inset-inline-start:0;border-radius:2px;background:var(--tone)}
.amoeba-v2 .kpi-budget-rail > u {position:absolute;inset-block:-2px;width:1px;background:var(--board-ink-2);opacity:.45}
.amoeba-v2 .kpi-budget b {font-variant-numeric:tabular-nums;color:var(--board-ink-2)}
.amoeba-v2 .demo-tag {flex:none;padding:0 5px;border:1px solid var(--board-line);border-radius:4px;background:var(--board-pill);color:var(--board-hint);font-size:10px;font-weight:600;letter-spacing:.02em}

/* --- the three analysis panels ------------------------------------------ */
.amoeba-v2 .overview-charts {display:grid;gap:14px}
.amoeba-v2 .overview-chart-pair {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
.amoeba-v2 .overview-chart-panel {min-width:0;display:flex;flex-direction:column;padding:14px 16px 15px;background:var(--board-card);border:1px solid var(--board-line);border-radius:12px;box-shadow:var(--board-shadow)}
.amoeba-v2 .overview-chart-panel > h2 small {margin-inline-start:auto;font-size:11px;font-weight:500;color:var(--board-hint)}

/* sales mix: one whole split into four same-unit parts */
.amoeba-v2 .mix-total {display:flex;align-items:baseline;gap:7px;margin-bottom:9px}
.amoeba-v2 .mix-total b {font-size:clamp(21px,2.3cqw,28px);font-weight:650;letter-spacing:-.04em;line-height:1.1}
.amoeba-v2 .mix-total small {font-size:12px;color:var(--board-muted)}
.amoeba-v2 .mix-bar {display:flex;gap:2px;height:30px;margin-bottom:11px}
.amoeba-v2 .mix-bar > i {min-width:0;border-radius:3px;background:var(--tone);display:grid;place-items:center;color:#fff;font-size:11px;font-weight:650;font-style:normal;overflow:hidden}
.amoeba-v2 .mix-legend {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 14px;margin:0}
.amoeba-v2 .mix-legend > div {display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;gap:7px;font-size:13px}
.amoeba-v2 .mix-legend i {width:8px;height:8px;border-radius:2px;background:var(--tone);align-self:center}
.amoeba-v2 .mix-legend dt {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--board-muted)}
.amoeba-v2 .mix-legend dd {margin:0;font-weight:650;white-space:nowrap}
.amoeba-v2 .mix-legend dd small {margin-inline-start:4px;font-weight:500;color:var(--board-muted)}
.amoeba-v2 .charging-strip {display:flex;align-items:center;gap:10px;margin-top:auto;padding:9px 11px;border-radius:9px;background:linear-gradient(100deg,var(--board-soft),var(--board-card));border:1px solid var(--board-line-2);font-size:13px}
.amoeba-v2 .charging-strip > svg {flex:none;color:var(--tone-violet)}
.amoeba-v2 .charging-strip span {color:var(--board-muted)}
.amoeba-v2 .charging-strip b {margin-inline-start:auto;font-size:16px;font-weight:650;white-space:nowrap}

/* gross profit: diverging bars on a shared zero axis */
.amoeba-v2 .gross-rows {display:grid;gap:11px;margin:0}
.amoeba-v2 .gross-rows > div {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:3px 8px;font-size:13px}
.amoeba-v2 .gross-rows dt {display:flex;align-items:center;gap:6px;min-width:0;color:var(--board-muted);--tone:var(--board-hint)}
.amoeba-v2 .gross-rows dt > .gross-label {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v2 .gross-rows dd {margin:0;font-weight:650;white-space:nowrap;font-variant-numeric:tabular-nums}
.amoeba-v2 .gross-rows dd.is-loss {color:var(--board-up)}
.amoeba-v2 .gross-track {grid-column:1 / -1;position:relative;height:11px;border-radius:3px;background:var(--board-track);overflow:hidden}
.amoeba-v2 .gross-track > i {position:absolute;inset-block:0;background:var(--tone-blue);border-radius:3px}
.amoeba-v2 .gross-track > i.is-loss {background:var(--board-up)}
.amoeba-v2 .gross-track > u {position:absolute;inset-block:-1px;width:1px;background:var(--board-ink-2);opacity:.5;z-index:1}
.amoeba-v2 .gross-foot {display:flex;justify-content:space-between;gap:8px;margin-top:11px;padding-top:9px;border-top:1px dashed var(--board-line);font-size:12px;color:var(--board-muted)}
.amoeba-v2 .gross-foot b {color:var(--board-ink);font-weight:650}

/* trend */
.amoeba-v2 .trend-head {display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-bottom:4px}
.amoeba-v2 .trend-head h2 {margin:0}
.amoeba-v2 .trend-picker {display:flex;gap:5px;margin-inline-start:auto;flex-wrap:wrap}
.amoeba-v2 .trend-picker button {display:inline-flex;align-items:center;gap:5px;padding:4px 10px;font:inherit;font-size:12px;font-weight:600;color:var(--board-muted);background:var(--board-card);border:1px solid var(--board-line);border-radius:999px;cursor:pointer}
.amoeba-v2 .trend-picker button:hover {border-color:var(--tone);color:var(--tone)}
.amoeba-v2 .trend-picker button[aria-pressed=true] {color:#fff;background:var(--tone);border-color:transparent}
.amoeba-v2 .trend-picker button[aria-pressed=true]:focus-visible {outline-color:var(--board-ink)}
.amoeba-v2 .trend-meta {display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;margin-bottom:2px;color:var(--board-muted);font-size:12px}
.amoeba-v2 .trend-meta b {color:var(--board-ink);font-size:17px;font-weight:650;letter-spacing:-.03em}
.amoeba-v2 .trend-meta .trend-range {margin-inline-start:auto}
.amoeba-v2 .trend-plot {min-width:0;height:168px;margin-inline:-4px}
.amoeba-v2 .trend-tip {padding:7px 10px;background:var(--board-card);border:1px solid var(--board-line);border-radius:8px;box-shadow:0 6px 18px rgba(60,40,20,.14);font-size:12px}
.amoeba-v2 .trend-tip p {color:var(--board-muted);margin-bottom:2px}
.amoeba-v2 .trend-tip b {font-size:14px;font-weight:650}
.amoeba-v2 .overview-chart-note {margin-top:8px;color:var(--board-muted);font-size:12px}
@container (max-width:1180px) {
  .amoeba-v2 .overview-kpi-grid {grid-template-columns:repeat(3,minmax(0,1fr))}
}
@container (max-width:680px) {
  .amoeba-v2 .overview-chart-pair {grid-template-columns:minmax(0,1fr)}
  .amoeba-v2 .mix-legend {grid-template-columns:minmax(0,1fr)}
}
@container (max-width:560px) {
  .amoeba-v2 .overview {gap:11px}
  .amoeba-v2 .overview-lead {grid-template-columns:1fr;gap:7px;padding:12px 14px}
  .amoeba-v2 .overview-lead header {display:flex;align-items:center;justify-content:space-between;border:0;padding:0}
  .amoeba-v2 .overview-lead p {font-size:14px}
  .amoeba-v2 .overview-kpi-grid {grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .amoeba-v2 .overview-kpi {padding:11px 12px 10px}
  .amoeba-v2 .kpi-spark {height:24px}
}
.amoeba-v2 .mast {padding:8px 0 15px;border-bottom:2px solid var(--board-brand)}.amoeba-v2 .controls {gap:8px;max-width:100%;margin-inline-start:auto}
.amoeba-v2 .controls button.refresh-button {width:32px;height:32px;background:var(--board-card);border:1px solid var(--board-line);border-radius:7px;color:var(--board-ink-2);box-shadow:none}
.amoeba-v2 .controls button.refresh-button:hover {border-color:var(--board-brand-line);color:var(--board-brand);background:var(--board-brand-soft)}
.amoeba-v2 .topic-section {margin:16px 0}
.amoeba-v2 .topic-section-head {display:flex;align-items:center;gap:9px;margin:0 0 10px}
.amoeba-v2 .topic-section-head h2 {display:flex;align-items:center;gap:7px;font-size:15px}
.amoeba-v2 .topic-section-head h2 > svg {flex:none;color:var(--board-brand)}
.amoeba-v2 .topic-section-head .caption {font-size:12px}
.amoeba-v2 .topic-section-head::after {content:"";flex:1;height:1px;background:var(--board-line)}
.amoeba-v2 .topic-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(222px,100%),1fr));gap:10px}
/* A short section must not leave one lonely card beside a wide gap. */
.amoeba-v2 .topic-grid[data-count="1"] {grid-template-columns:minmax(0,min(100%,360px))}
.amoeba-v2 .topic-grid[data-count="2"] {grid-template-columns:repeat(2,minmax(0,1fr))}
.amoeba-v2 .topic-grid[data-count="3"] {grid-template-columns:repeat(3,minmax(0,1fr))}
@container (max-width:680px) {
  .amoeba-v2 .topic-grid[data-count="3"] {grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container (max-width:460px) {
  .amoeba-v2 .topic-grid,.amoeba-v2 .topic-grid[data-count="2"],.amoeba-v2 .topic-grid[data-count="3"] {grid-template-columns:minmax(0,1fr)}
}
.amoeba-v2 .topic-card {position:relative;min-width:0;display:grid;align-content:start;gap:7px;padding:13px 14px 12px;overflow:hidden;text-align:start;font:inherit;color:var(--board-ink);background:var(--board-card);border:1px solid var(--board-line);border-radius:11px;box-shadow:var(--board-shadow);cursor:pointer;transition:border-color .16s,box-shadow .16s,transform .16s}
.amoeba-v2 .topic-card::before {content:"";position:absolute;inset-inline:0;top:0;height:3px;background:var(--tone)}
.amoeba-v2 .topic-card:is(:hover,:focus-visible) {border-color:var(--tone);box-shadow:0 5px 16px rgba(120,84,40,.11);transform:translateY(-1px)}
.amoeba-v2 .topic-card:focus-visible {outline:2px solid var(--board-brand);outline-offset:-2px}
.amoeba-v2 .topic-card[aria-pressed=true] {border-color:var(--tone);box-shadow:0 0 0 1px var(--tone) inset}
.amoeba-v2 .topic-card-name {display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;line-height:1.4;color:var(--board-ink-2)}
.amoeba-v2 .topic-card-name > .topic-label {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v2 .topic-card-name > svg:last-child {margin-inline-start:auto;flex:none;color:var(--board-hint)}
.amoeba-v2 .topic-card-value {display:flex;align-items:baseline;flex-wrap:wrap;gap:4px;font-size:clamp(18px,1.9cqw,24px);line-height:1.1;font-weight:650;letter-spacing:-.04em}
.amoeba-v2 .topic-card-value small {font-size:12px;font-weight:500;letter-spacing:0;color:var(--board-muted)}
.amoeba-v2 .topic-card-foot {display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--board-muted)}
.amoeba-v2 .topic-card-note {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v2 .offer-table {width:100%;margin-top:10px;border-collapse:separate;border-spacing:0;background:var(--board-card);border:1px solid var(--board-line);border-radius:11px;overflow:hidden;box-shadow:var(--board-shadow);font-size:13px}
.amoeba-v2 .offer-table caption {padding:11px 14px 2px;text-align:start;font-weight:650;color:var(--board-ink)}
.amoeba-v2 .offer-table :is(th,td) {padding:8px 14px;text-align:start;border-bottom:1px solid var(--board-line-2);white-space:nowrap}
.amoeba-v2 .offer-table thead th {font-size:12px;font-weight:600;color:var(--board-muted);background:var(--board-soft)}
.amoeba-v2 .offer-table .num {text-align:end;font-variant-numeric:tabular-nums}
.amoeba-v2 .offer-table tbody tr:hover {background:var(--board-soft)}
.amoeba-v2 .offer-table tbody tr:last-child :is(th,td) {border-bottom:0}
.amoeba-v2 .offer-table tfoot :is(th,td) {font-weight:650;background:var(--board-soft);border-top:1px solid var(--board-line);border-bottom:0}
.amoeba-v2 .offer-table button {padding:0;border:0;background:none;font:inherit;font-weight:600;color:var(--board-ink);cursor:pointer;text-align:start}
.amoeba-v2 .offer-table button:hover,.amoeba-v2 .offer-table button[aria-pressed=true] {color:var(--board-brand)}
.amoeba-v2 .offer-rule {font-size:12px;color:var(--board-muted);white-space:normal}
.amoeba-v2 .offer-share {display:flex;align-items:center;justify-content:flex-end;gap:8px}
.amoeba-v2 .offer-share > span {width:clamp(48px,9cqw,110px);height:6px;border-radius:3px;background:var(--board-track);overflow:hidden}
.amoeba-v2 .offer-share > span > i {display:block;height:100%;border-radius:3px;background:var(--tone-blue)}
@container (max-width:620px) {.amoeba-v2 .offer-table .offer-rule {display:none}}
.amoeba-v2 .report-group {margin:14px 0;min-width:0}
.amoeba-v2 .report-group > .rank {margin-top:12px}
.amoeba-v2 .metric-focus {scroll-margin-block-start:8px;display:grid;gap:12px;background:linear-gradient(100deg,var(--board-brand-soft),var(--board-card) 40%);border:1px solid var(--board-line);border-inline-start:3px solid var(--board-brand);border-radius:11px;padding:14px 16px;margin:14px 0;box-shadow:var(--board-shadow)}
.amoeba-v2 .focus-head,.amoeba-v2 .metric-crumbs,.amoeba-v2 .metric-links {display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.amoeba-v2 .focus-head {justify-content:space-between}
.amoeba-v2 .metric-crumbs {font-size:14px;gap:5px}
.amoeba-v2 .metric-crumbs button {color:var(--board-brand);padding:2px;border:0;background:transparent;cursor:pointer}
.amoeba-v2 .focus-action {display:inline-flex;align-items:center;gap:5px;color:var(--board-brand);background:var(--board-soft);border:1px solid var(--board-line);border-radius:5px;padding:5px 9px;cursor:pointer}
.amoeba-v2 .metric-links h3 {font-size:12px;color:var(--board-muted);min-width:6em}
.amoeba-v2 .metric-links button {display:inline-flex;align-items:center;gap:6px;padding:5px 9px;background:var(--board-card);color:var(--board-ink);border:1px solid var(--board-line);border-radius:999px;cursor:pointer}
.amoeba-v2 .metric-links button:hover {border-color:var(--board-brand);color:var(--board-brand)}
.amoeba-v2 .metric-links button b {font-variant-numeric:tabular-nums}
/* The topic cards carry their own pressed state; keep the outline for the rest. */
.amoeba-v2 .report-group button:not(.topic-card)[aria-pressed=true] {outline:2px solid var(--board-brand);outline-offset:-2px}
.amoeba-v2 .rank .rank-name {position:relative;display:grid;gap:4px}
.amoeba-v2 .rank .rank-name i {height:5px;border-radius:3px;background:var(--tone-blue);opacity:.9}
.amoeba-v2 .path {gap:5px;color:var(--board-muted);margin:12px 0;min-height:24px}
.amoeba-v2 :is(.path,.rank) button {font:inherit;cursor:pointer;color:inherit}
.amoeba-v2 button:focus-visible {outline:2px solid var(--board-brand);outline-offset:2px}
.amoeba-v2 .path button {background:none;border:0;padding:4px;color:var(--board-muted)}
.amoeba-v2 .path button:hover {text-decoration:underline;color:var(--board-brand)}
.amoeba-v2 time,.amoeba-v2 .caption,.amoeba-v2 .empty {color:var(--board-muted)}
.amoeba-v2 .topics {position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"jump strip more" "pager pager pager";align-items:center;gap:7px 10px;min-width:0;padding:9px 12px 11px;margin:12px 0;background:var(--board-soft);border:1px solid var(--board-line);border-radius:16px;box-shadow:var(--board-shadow);overflow:hidden}
.amoeba-v2 .topic-jump {grid-area:jump;display:flex;align-items:center;gap:9px;min-width:0;min-height:36px;max-width:clamp(155px,23cqw,240px);padding:0 11px;border:1px solid var(--board-brand-line);border-radius:999px;background:linear-gradient(135deg,var(--board-brand-soft),var(--board-card) 82%);color:var(--board-brand);font:inherit;font-weight:700;cursor:pointer}
.amoeba-v2 .topic-jump:hover,.amoeba-v2 .topic-jump[aria-expanded=true] {border-color:var(--board-brand)}
.amoeba-v2 .topic-jump::before {content:"";flex:none;width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 0 3px var(--board-brand-soft)}
.amoeba-v2 .topic-jump > span {flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:start}
.amoeba-v2 .topic-jump > svg {flex:none}
.amoeba-v2 .topic-jump[aria-expanded=true] > svg {transform:rotate(180deg)}
.amoeba-v2 .topic-menu-panel ul[role=menu] {box-sizing:border-box;min-width:min(208px,calc(100vw - 28px));max-width:min(320px,calc(100vw - 28px));max-height:min(360px,55dvh);overflow:auto;overscroll-behavior:contain;padding:5px;background:var(--board-card);border:1px solid var(--board-line);border-radius:13px;box-shadow:0 8px 25px rgba(34,23,15,.16)}
.amoeba-v2 .topic-menu-panel li[role=menuitemradio] {padding:8px 10px;color:var(--board-ink);line-height:1.45;border-radius:8px}
.amoeba-v2 .topic-menu-panel li[role=menuitemradio]:is(:hover,:focus-visible) {background:var(--board-soft);outline:1px solid var(--board-brand-line);outline-offset:-1px}
.amoeba-v2 .topic-menu-panel li[aria-checked=true] {background:linear-gradient(95deg,var(--board-brand-soft),var(--board-soft));color:var(--board-brand);font-weight:700}
.amoeba-v2 .topic-menu-label {display:flex;justify-content:space-between;align-items:center;gap:12px;min-width:0;white-space:normal;overflow-wrap:anywhere}
.amoeba-v2 .topic-menu-label svg {flex:none}
.amoeba-v2 .topic-strip {grid-area:strip;display:flex;gap:10px;min-width:0;overflow-x:auto;scrollbar-width:none;padding:2px 0}
.amoeba-v2 .topic-strip::-webkit-scrollbar {display:none}
.amoeba-v2 .topic-strip button,.amoeba-v2 .more-boards {flex:none;display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:0 14px;white-space:nowrap;border:1px solid var(--board-line);border-radius:11px;background:var(--board-card);color:var(--board-muted);font:inherit;font-weight:600;cursor:pointer}
.amoeba-v2 .topic-strip [aria-selected=true] {background:linear-gradient(125deg,#c74730,#c8102e);border-color:transparent;color:white}
.amoeba-v2 .more-boards {grid-area:more;padding:0;width:34px}
.amoeba-v2 .topic-strip button:focus-visible {outline-offset:-3px}
.amoeba-v2 .topic-strip [aria-selected=true]:focus-visible {outline-color:white}
.amoeba-v2 .more-boards:hover,.amoeba-v2 .topic-strip button:not([aria-selected=true]):hover {border-color:var(--board-brand);color:var(--board-brand)}
.amoeba-v2 .topic-pager {grid-area:pager;justify-self:end;display:flex;align-items:center;gap:8px;color:var(--board-muted);font-size:12px}
.amoeba-v2 .topic-pager button {display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:50%;background:var(--board-track);color:var(--board-muted);cursor:pointer}
.amoeba-v2 .topic-pager button:hover:not(:disabled) {color:var(--board-brand);background:var(--board-brand-soft)}
.amoeba-v2 .topic-pager button:disabled {opacity:.35;cursor:default}
.amoeba-v2 .topic-pager b {color:var(--board-brand);font-size:15px}
.amoeba-v2 .topic-progress {position:absolute;inset-inline-start:0;bottom:0;height:3px;border-radius:0 3px 3px 0;background:linear-gradient(90deg,#e8724e,#c8102e)}
@container (max-width:620px) {
  .amoeba-v2 .topics {grid-template-columns:minmax(0,1fr) auto auto;grid-template-areas:"jump pager more" "strip strip strip";gap:7px 8px}
  .amoeba-v2 .topic-jump {max-width:none}
}
@container (max-width:440px) {
  .amoeba-v2 .controls {width:100%;display:grid;grid-template-columns:minmax(0,1fr) auto auto}
  .amoeba-v2 .controls > div:first-child {display:contents}
  .amoeba-v2 .controls [role=radiogroup] {grid-column:1 / -1;justify-self:start}
}
.amoeba-v2 .rank-grid {display:grid;gap:10px}
.amoeba-v2 .rank small {color:var(--board-muted)}
.amoeba-v2 .section-head {margin:20px 0 10px}
.amoeba-v2 .rank-grid {grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr));align-items:start}
.amoeba-v2 .rank,.amoeba-v2 .detail {border:1px solid var(--board-line);background:var(--board-card);border-radius:11px;overflow:hidden;box-shadow:var(--board-shadow)}
.amoeba-v2 .rank h3,.amoeba-v2 .detail {padding:14px}
.amoeba-v2 .rank h3 {border-bottom:1px solid var(--board-line);background:var(--board-soft);font-size:13px}
.amoeba-v2 .rank ol {list-style:none;padding:0 12px;margin:0;max-height:27rem;overflow:auto}
.amoeba-v2 .rank li + li {border-top:1px solid var(--board-line-2)}
.amoeba-v2 .rank button {display:grid;grid-template-columns:2ch minmax(0,1fr) auto 14px;align-items:center;gap:8px;width:100%;padding:9px 0;border:0;text-align:start;background:transparent}
.amoeba-v2 .rank button:hover {background:var(--board-soft);color:var(--board-brand)}
.amoeba-v2 .rank button span {overflow-wrap:anywhere}
.amoeba-v2 .rank button b {font-variant-numeric:tabular-nums;font-weight:650}
/* The leaders carry a touch more weight; the rest stay recessive. */
.amoeba-v2 .rank li:nth-child(-n+3) .rank-name {font-weight:600}
.amoeba-v2 .rank li:nth-child(-n+3) small {color:var(--board-brand);font-weight:700}
.amoeba-v2 .empty {padding:16px}
.amoeba-v2 .detail table {width:100%;border-collapse:collapse;margin-top:8px;font-variant-numeric:tabular-nums}
.amoeba-v2 .detail :is(th,td) {padding:8px 4px;border-bottom:1px solid var(--board-line-2);text-align:start}
.amoeba-v2 .detail thead th {font-size:12px;font-weight:600;color:var(--board-muted)}
.amoeba-v2 .detail p {margin-top:8px;color:var(--board-muted);font-size:12px}
.amoeba-v2 .section-head h2 {display:flex;align-items:center;gap:7px}
@media(max-width:600px){.amoeba-v2 .mast{align-items:start}.amoeba-v2 .controls{gap:6px}}
@media print {
  body:has(.amoeba-v2) :is(aside,button[aria-label="编辑看板"]) {display:none!important}
  body:has(.amoeba-v2) :is(html,main,section,div):has(.amoeba-v2),.amoeba-v2 .rank ol {height:auto!important;max-height:none!important;overflow:visible!important}
  .amoeba-v2 {display:block;height:auto}
  .amoeba-v2 .board-content {overflow:visible}
  .amoeba-v2 .controls,.amoeba-v2 .topics {display:none}
  .amoeba-v2 .rank li,.amoeba-v2 tr {break-inside:avoid}
}
`;

function metricName(card: AmoebaMetricCard, locale: Locale) {
  return locale === "zh" ? card.name_zh : card.name_en;
}

function displayValue(
  value: number | null | undefined,
  card: AmoebaMetricCard,
  locale: Locale,
) {
  if (value == null || card.format !== "money")
    return formatMetricValue(value, card.format, card.unit, locale);
  if (locale === "en")
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: "CNY",
      notation: "compact",
    }).format(value);
  const amount = formatMetricValue(value, card.format, "", locale);
  return /[万亿]$/.test(amount) ? `${amount}元` : `${amount} 元`;
}

function comparison(card: AmoebaMetricCard, dim: AmoebaDim) {
  const value = card.comparisons?.[dim];
  return (dim === "m" ? formatBudgetPct(value) : formatDelta(value)) || "—";
}

const topics = ["core", "oil", "nonoil", "energy", "finance", "pay"] as const;
type Topic = (typeof topics)[number];

const businessMetrics = {
  oil: [
    "oil",
    "gas",
    "die",
    "gasgp",
    "guntimes",
    "gunvol",
    "eff",
    "cardratio",
    "lossrate",
  ],
  nonoil: [
    "rev",
    "nonoilgp",
    "tonnonoilgp",
    "gprate",
    "noncust",
    "conv",
    "tonnonoil",
    "invdays",
    "deadsku",
  ],
  energy: [
    "ng",
    "kwh",
    "lng",
    "cng",
    "chgpergun",
    "chgfee",
    "nggp",
    "chggp",
    "neogp",
  ],
};
const overviewMetrics = [
  ["oil", "oil"],
  ["ng", "energy"],
  ["kwh", "energy"],
  ["rev", "nonoil"],
  ["profit", "finance"],
  ["dis", "finance"],
] as const;
const isOffer = (key: string) => /^dis[1-9]$/.test(key);

function topicGroups(topic: Topic, data?: AmoebaOverview | null) {
  if (!data || topic === "core") return [];
  return data.groups.flatMap(({ category, metric_keys }) => {
    const keys = metric_keys.filter((key) => {
      if (!data.metrics[key]) return false;
      if (topic === "pay") return category === "pay";
      if (topic === "finance")
        return (
          category === "profit" ||
          category === "discount" ||
          (category === "core" && (key === "profit" || key === "dis"))
        );
      return businessMetrics[topic].includes(key);
    });
    return keys.length ? [{ category, metric_keys: keys }] : [];
  });
}

function describeComparison(
  card: AmoebaMetricCard,
  dim: AmoebaDim,
  locale: Locale,
) {
  const pct = card.comparisons?.[dim];
  if (pct == null) return "";
  if (dim === "m")
    return locale === "zh"
      ? `，完成月预算的 ${formatBudgetPct(pct)}`
      : `, reaching ${formatBudgetPct(pct)} of monthly budget`;
  const reference = labels[locale].change[dim];
  if (locale === "en")
    return pct === 0
      ? `, unchanged ${reference}`
      : `, ${pct > 0 ? "up" : "down"} ${Math.abs(pct).toFixed(
          2,
        )}% ${reference}`;
  if (pct === 0)
    return dim === "y"
      ? "，与上年同期持平"
      : dim === "d"
      ? "，与上日持平"
      : "，与上个等长区间持平";
  return `，${reference}${pct > 0 ? "上升" : "下降"} ${Math.abs(pct).toFixed(
    2,
  )}%`;
}

/** Rise / fall pill. `neutral` metrics (discount spend) never read as good or bad. */
function ChangePill({
  card,
  dim,
  locale,
  neutral = false,
}: {
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  locale: Locale;
  neutral?: boolean;
}) {
  const t = labels[locale];
  const pct = card.comparisons?.[dim];
  if (pct == null) return null;
  // Budget attainment reads against 100%; the other periods against zero.
  const gap = dim === "m" ? pct - 100 : pct;
  const tone =
    neutral || Math.abs(gap) < 0.005 ? "flat" : gap > 0 ? "rise" : "fall";
  const Arrow =
    tone === "rise" ? ArrowUpRight : tone === "fall" ? ArrowDownRight : Minus;
  return (
    <span className={`change-pill ${tone}`}>
      <Arrow size={12} strokeWidth={2.4} aria-hidden />
      {comparison(card, dim)}
      <small>{t.change[dim]}</small>
    </span>
  );
}

/** Seven-day sparkline drawn as a soft area under a line in the card's tone. */
const dayMs = 86_400_000;
const formatDay = (day: number) => new Date(day).toISOString().slice(0, 10);

function datedSpark(spark: AmoebaMetricCard["spark"]) {
  return spark
    .map(({ date, value }) => ({ date, day: Date.parse(date), value }))
    .filter(({ day }) => Number.isFinite(day))
    .sort((a, b) => a.day - b.day);
}

function KpiSpark({
  card,
  asof,
}: {
  card: AmoebaMetricCard;
  asof: string | null;
}) {
  const gradient = useId().replace(/:/g, "");
  const end = asof ? Date.parse(asof) : datedSpark(card.spark).at(-1)?.day;
  const byDate = new Map(card.spark.map(({ date, value }) => [date, value]));
  const points =
    end !== undefined && Number.isFinite(end)
      ? Array.from({ length: 7 }, (_, index) => {
          const date = formatDay(end - (6 - index) * dayMs);
          return { date, value: byDate.get(date) ?? null };
        })
      : [];
  if (!points.some(({ value }) => value !== null))
    return <div className="kpi-spark" aria-hidden />;
  return (
    <div className="kpi-spark" aria-hidden>
      <ResponsiveContainer width="100%" height="100%" minWidth={1}>
        <AreaChart
          data={points}
          margin={{ top: 3, right: 2, bottom: 1, left: 2 }}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--tone)" stopOpacity={0.32} />
              <stop offset="100%" stopColor="var(--tone)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Area
            dataKey="value"
            type="monotone"
            stroke="var(--tone)"
            strokeWidth={1.8}
            fill={`url(#${gradient})`}
            connectNulls={false}
            dot={{ r: 1.5, strokeWidth: 0, fill: "var(--tone)" }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function DemoTag({ locale }: { locale: Locale }) {
  return (
    <span className="demo-tag" title={labels[locale].demoHint}>
      {labels[locale].demo}
    </span>
  );
}

function ValueSource({
  card,
  dim,
  locale,
}: {
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  locale: Locale;
}) {
  if (isDemoCard(card)) return <DemoTag locale={locale} />;
  if (card.dims[dim] == null) return null;
  return <small className="caption">{labels[locale].reported}</small>;
}

function OperatingSummary({
  cards,
  data,
  locale,
}: {
  cards: AmoebaMetricCard[];
  data: AmoebaOverview;
  locale: Locale;
}) {
  const { dim } = data;
  // The summary is the reader's first sentence, so it only cites real figures.
  const reported = cards.filter(
    (card) => card.dims[dim] != null && !isDemoCard(card),
  );
  const lead =
    reported.find((card) => card.metric_key === "profit") ?? reported[0];
  if (!lead) return <p>{labels[locale].noMetrics}</p>;
  const operations = reported.filter(
    (card) => card !== lead && card.metric_key !== "dis",
  );
  const comparable = operations.filter(
    (card) => card.comparisons?.[dim] != null,
  );
  // Highlight the largest movement, or the lowest attainment when the baseline is a budget.
  const score = (card: AmoebaMetricCard) => {
    const pct = card.comparisons![dim]!;
    return dim === "m" ? -pct : Math.abs(pct);
  };
  const highlight =
    comparable.sort((a, b) => score(b) - score(a))[0] ?? operations[0];
  const profits = grossSeries.map(([key]) => data.metrics[key]);
  let grossMix = "";
  if (
    profits.every(
      (card) =>
        card?.dims[dim] != null && card.dims[dim]! >= 0 && !isDemoCard(card),
    )
  ) {
    const total = profits.reduce((sum, card) => sum + card.dims[dim]!, 0);
    if (total > 0) {
      const top = profits.reduce((a, b) =>
        a.dims[dim]! >= b.dims[dim]! ? a : b,
      );
      const share = `${((top.dims[dim]! / total) * 100).toFixed(1)}%`;
      grossMix =
        locale === "zh"
          ? `${metricName(top, locale)}占四项业务毛利的 ${share}。`
          : `${metricName(
              top,
              locale,
            )} accounted for ${share} of gross profit. `;
    }
  }
  const sentence = (card: AmoebaMetricCard) => {
    const pct = card.comparisons?.[dim];
    const gap = pct == null ? 0 : dim === "m" ? pct - 100 : pct;
    const tone = gap > 0 ? "lead-rise" : gap < 0 ? "lead-fall" : undefined;
    return (
      <>
        {metricName(card, locale)}
        {locale === "zh" ? "为 " : " was "}
        <strong>{displayValue(card.dims[dim], card, locale)}</strong>
        <span className={tone}>{describeComparison(card, dim, locale)}</span>
        {locale === "zh" ? "。" : ". "}
      </>
    );
  };
  return (
    <p>
      {sentence(lead)}
      {grossMix}
      {highlight && sentence(highlight)}
    </p>
  );
}

function Overview({
  data,
  locale,
  onMetric,
}: {
  data: AmoebaOverview;
  locale: Locale;
  onMetric: (topic: Topic, key: string) => void;
}) {
  const t = labels[locale];
  const { start } = useBoardPeriod();
  const { asof, dim } = data;
  const entries = overviewMetrics.flatMap(([key, topic]) => {
    const card = data.metrics[key];
    return card ? [{ card, topic }] : [];
  });
  const cards = entries.map(({ card }) => card);
  return (
    <div className="overview">
      <section className="overview-lead" aria-label={t.operatingSummary}>
        <header>
          <h2>
            <Sparkles size={15} aria-hidden />
            {t.operatingSummary}
          </h2>
          {asof && (
            <time dateTime={asof}>
              {dim === "d" || start === asof ? asof : `${start} – ${asof}`}
            </time>
          )}
        </header>
        <OperatingSummary cards={cards} data={data} locale={locale} />
      </section>
      <section className="overview-kpis" aria-label={t.coreMetrics}>
        <h2>
          <Gauge size={15} aria-hidden />
          {t.coreMetrics}
        </h2>
        {cards.length ? (
          <div className="overview-kpi-grid">
            {entries.map(({ card, topic }) => {
              const value = card.dims[dim];
              const money = card.format === "money";
              const number =
                money && locale === "en"
                  ? displayValue(value, card, locale)
                  : formatMetricValue(value, card.format, "", locale);
              const unit = money
                ? locale === "zh"
                  ? "元"
                  : ""
                : card.format === "percent"
                ? ""
                : card.unit;
              // Month view already shows attainment in the pill; the rail adds it elsewhere.
              const budget = card.comparisons?.m;
              const showRail = dim !== "m" && budget != null;
              return (
                <button
                  type="button"
                  key={card.metric_key}
                  className="overview-kpi"
                  style={toneStyle(toneOf(card.metric_key))}
                  onClick={() => onMetric(topic, card.metric_key)}
                >
                  <span className="overview-kpi-name">
                    <MetricIcon card={card} size={15} />
                    <span className="kpi-label">
                      {metricName(card, locale)}
                    </span>
                    {isDemoCard(card) && <DemoTag locale={locale} />}
                    <ChevronRight size={13} aria-hidden />
                  </span>
                  <strong className="overview-kpi-value">
                    {number}
                    {value != null && unit && <small>{unit}</small>}
                  </strong>
                  <ChangePill
                    card={card}
                    dim={dim}
                    locale={locale}
                    neutral={card.metric_key === "dis"}
                  />
                  <KpiSpark card={card} asof={asof} />
                  {showRail && (
                    <span className="kpi-budget">
                      {t.budgetRail}
                      <span className="kpi-budget-rail" aria-hidden>
                        <i
                          style={{
                            width: `${Math.min(100, Math.max(0, budget))}%`,
                          }}
                        />
                      </span>
                      <b>{formatBudgetPct(budget)}</b>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="empty">{t.noMetrics}</p>
        )}
      </section>
      <OverviewCharts data={data} locale={locale} cards={cards} />
    </div>
  );
}

const salesSeries = [
  ["gas", "汽油销量", "Gasoline sales"],
  ["die", "柴油销量", "Diesel sales"],
  ["lng", "LNG销量", "LNG sales"],
  ["cng", "CNG销量", "CNG sales"],
] as const;

const grossSeries = [
  ["gasgp", "油品毛利", "Fuel gross profit"],
  ["nonoilgp", "非油毛利", "Non-fuel gross profit"],
  ["nggp", "天然气毛利", "Natural gas gross profit"],
  ["chggp", "充电毛利", "Charging gross profit"],
] as const;

/** Daily line for the selected metric, with a 7-day mean and a crosshair tooltip. */
function TrendPanel({
  cards,
  locale,
  headingId,
  asof,
  start,
}: {
  cards: AmoebaMetricCard[];
  locale: Locale;
  headingId: string;
  asof: string | null;
  start: string | undefined;
}) {
  const zh = locale === "zh";
  const [metricKey, setMetricKey] = useState("");
  const gradient = useId().replace(/:/g, "");
  const plottable = cards.filter((card) =>
    card.spark.some(({ value }) => value !== null),
  );
  const active =
    cards.find((card) => card.metric_key === metricKey) ??
    plottable[0] ??
    cards[0];
  const points = datedSpark(active?.spark ?? []);
  const observed = points.filter(({ value }) => value !== null);
  const firstDay = start ? Date.parse(start) : points[0]?.day;
  const lastDay = asof ? Date.parse(asof) : points.at(-1)?.day;
  const terminal = (day: number) => ({
    day,
    date: formatDay(day),
    value: null,
  });
  const windowPoints =
    firstDay !== undefined &&
    lastDay !== undefined &&
    Number.isFinite(firstDay) &&
    Number.isFinite(lastDay)
      ? [
          ...(points[0] && firstDay < points[0].day
            ? [terminal(firstDay)]
            : []),
          ...points,
          ...(points.at(-1) && lastDay > points.at(-1)!.day
            ? [terminal(lastDay)]
            : []),
        ]
      : points;
  // Insert a blank day across gaps so the line breaks instead of bridging them.
  const series = windowPoints.flatMap((point, index) => {
    const previous = windowPoints[index - 1];
    if (!previous || point.day - previous.day <= dayMs) return [point];
    const day = previous.day + dayMs;
    return [
      { day, date: new Date(day).toISOString().slice(0, 10), value: null },
      point,
    ];
  });
  const mean = observed.length
    ? observed.reduce((sum, { value }) => sum + value!, 0) / observed.length
    : null;
  const compact = new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  const unit = active?.format === "money" ? (zh ? "元" : "CNY") : active?.unit;
  const latest = observed.at(-1);

  return (
    <section
      className="overview-chart-panel"
      aria-labelledby={headingId}
      style={toneStyle(active ? toneOf(active.metric_key) : undefined)}
    >
      <div className="trend-head">
        <h2 id={headingId}>
          <ChartLine size={15} aria-hidden />
          {zh ? "近期经营走势" : "Recent Operating Trends"}
        </h2>
        {cards.length > 0 && (
          <div
            className="trend-picker"
            role="group"
            aria-label={zh ? "指标" : "Metric"}
          >
            {cards.map((card) => (
              <button
                key={card.metric_key}
                type="button"
                aria-pressed={card.metric_key === active?.metric_key}
                style={toneStyle(toneOf(card.metric_key))}
                onClick={() => setMetricKey(card.metric_key)}
              >
                {metricName(card, locale)}
              </button>
            ))}
          </div>
        )}
      </div>
      {active && observed.length > 0 ? (
        <>
          <div className="trend-meta">
            {latest && (
              <>
                <span>
                  {zh ? "最近有值日" : "Latest available"} ·{" "}
                  <time dateTime={latest.date}>{latest.date}</time>
                </span>
                <b>{displayValue(latest.value, active, locale)}</b>
              </>
            )}
            <span>
              {zh ? "日度" : "Daily"}
              {unit && ` · ${unit}`}
            </span>
            {isDemoCard(active) && <DemoTag locale={locale} />}
            {firstDay !== undefined &&
              lastDay !== undefined &&
              Number.isFinite(firstDay) &&
              Number.isFinite(lastDay) && (
                <span className="trend-range">
                  {formatDay(firstDay)}
                  {firstDay !== lastDay && ` – ${formatDay(lastDay)}`}
                </span>
              )}
            {mean !== null && (
              <span>
                {zh ? "日均值" : "Daily mean"} ·{" "}
                {displayValue(mean, active, locale)}
              </span>
            )}
          </div>
          <div className="trend-plot">
            <ResponsiveContainer width="100%" height="100%" minWidth={1}>
              <AreaChart
                accessibilityLayer
                data={series}
                margin={{ top: 10, right: 12, bottom: 0, left: 0 }}
              >
                <defs>
                  <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor="var(--tone)"
                      stopOpacity={0.26}
                    />
                    <stop
                      offset="100%"
                      stopColor="var(--tone)"
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--board-line-2)" />
                <XAxis
                  dataKey="day"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={(day: number) => formatDay(day).slice(5)}
                  tick={{ fill: "var(--board-hint)", fontSize: 11 }}
                  axisLine={{ stroke: "var(--board-line)" }}
                  tickLine={false}
                  minTickGap={22}
                />
                <YAxis
                  width={48}
                  tickFormatter={(value: number) => compact.format(value)}
                  tick={{ fill: "var(--board-hint)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                {mean != null && (
                  <ReferenceLine
                    y={mean}
                    stroke="var(--board-ink-2)"
                    strokeOpacity={0.4}
                    label={{
                      value: zh ? "均值" : "Mean",
                      position: "insideTopRight",
                      fill: "var(--board-muted)",
                      fontSize: 11,
                    }}
                  />
                )}
                <Tooltip
                  cursor={{ stroke: "var(--tone)", strokeOpacity: 0.45 }}
                  content={({ active: shown, payload, label }) => {
                    const value = payload?.[0]?.value;
                    if (!shown || value == null) return null;
                    return (
                      <div className="trend-tip">
                        <p>{formatDay(Number(label))}</p>
                        <b>{displayValue(Number(value), active, locale)}</b>
                      </div>
                    );
                  }}
                />
                <Area
                  dataKey="value"
                  name={metricName(active, locale)}
                  type="monotone"
                  stroke="var(--tone)"
                  strokeWidth={2.2}
                  fill={`url(#${gradient})`}
                  dot={{
                    r: observed.length <= 14 ? 2.6 : 1.5,
                    strokeWidth: 0,
                    fill: "var(--tone)",
                  }}
                  activeDot={{
                    r: 4.5,
                    strokeWidth: 2,
                    stroke: "var(--board-card)",
                  }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          {observed.length < series.length && (
            <p className="overview-chart-note">
              {zh ? "部分日期无数据。" : "Some dates have no data."}
            </p>
          )}
        </>
      ) : (
        <p className="overview-chart-note">
          {zh ? "暂无趋势数据" : "No trend data"}
        </p>
      )}
    </section>
  );
}

function OverviewCharts({
  data,
  locale,
  cards,
}: {
  data: AmoebaOverview;
  locale: Locale;
  cards: AmoebaMetricCard[];
}) {
  const chartId = useId();
  const { start } = useBoardPeriod();
  const zh = locale === "zh";
  const currentValue = (card?: AmoebaMetricCard) =>
    card?.dims[data.dim] ?? null;
  const sales = salesSeries.map(([key, nameZh, nameEn]) => {
    const card = data.metrics[key];
    return {
      key,
      label: card ? metricName(card, locale) : zh ? nameZh : nameEn,
      value: currentValue(card),
      card,
    };
  });
  const gross = grossSeries.map(([key, nameZh, nameEn]) => {
    const card = data.metrics[key];
    return {
      key,
      label: card ? metricName(card, locale) : zh ? nameZh : nameEn,
      value: currentValue(card),
      card,
    };
  });
  const hasNegativeSales = sales.some(
    ({ value }) => value !== null && value < 0,
  );
  const missingSales = sales.some(({ value }) => value === null);
  const salesTotal = sales.reduce(
    (sum, row) => sum + Math.max(0, row.value ?? 0),
    0,
  );
  const showShares = !missingSales && !hasNegativeSales && salesTotal > 0;
  const salesDemo = sales.some(({ card }) => isDemoCard(card));
  const kwh = data.metrics.kwh;
  const perGun = data.metrics.chgpergun;
  const charging = currentValue(kwh) === null ? perGun ?? kwh : kwh;
  const grossValues = gross.map(({ value }) => value ?? 0);
  const grossMin = Math.min(0, ...grossValues);
  const grossMax = Math.max(0, ...grossValues);
  const grossSpan = grossMax - grossMin || 1;
  const zero = (-grossMin / grossSpan) * 100;
  const grossReported = gross.filter(
    ({ value, card }) => value !== null && !isDemoCard(card),
  );
  const grossTotal = grossReported.reduce((sum, { value }) => sum + value!, 0);
  const grossDemo = gross.some(({ card }) => isDemoCard(card));
  const totalCard = gross.find(({ card }) => card)?.card;

  return (
    <div className="overview-charts">
      <div className="overview-chart-pair">
        <section
          className="overview-chart-panel"
          aria-labelledby={`${chartId}-sales`}
        >
          <h2 id={`${chartId}-sales`}>
            <Layers size={15} aria-hidden />
            {zh ? "分类销量与新能源" : "Sales Mix and New Energy"}
            {salesDemo && <DemoTag locale={locale} />}
          </h2>
          <div className="mix-total">
            <b>
              {hasNegativeSales || sales.every(({ value }) => value === null)
                ? "—"
                : new Intl.NumberFormat(locale, {
                    maximumFractionDigits: 1,
                    notation: salesTotal >= 10000 ? "compact" : "standard",
                  }).format(salesTotal)}
            </b>
            <small>
              {salesDemo
                ? zh
                  ? "含示例数据 · 吨"
                  : "Includes example data · t"
                : missingSales
                ? zh
                  ? "已报销量 · 吨"
                  : "Reported sales · t"
                : zh
                ? "油气销量合计 · 吨"
                : "Fuel & gas total · t"}
            </small>
          </div>
          {showShares && (
            <div
              className="mix-bar"
              role="img"
              aria-label={sales
                .map(
                  ({ label, value }) =>
                    `${label} ${((value! / salesTotal) * 100).toFixed(1)}%`,
                )
                .join("，")}
            >
              {sales.map(({ key, value }) => {
                const share = (value! / salesTotal) * 100;
                if (share <= 0) return null;
                return (
                  <i
                    key={key}
                    style={{
                      ...toneStyle(toneOf(key)),
                      flex: `${share} 1 0px`,
                    }}
                  >
                    {share >= 12 && `${share.toFixed(0)}%`}
                  </i>
                );
              })}
            </div>
          )}
          <dl className="mix-legend">
            {sales.map(({ key, label, value, card }) => (
              <div key={key} style={toneStyle(toneOf(key))}>
                <i aria-hidden="true" />
                <dt>{label}</dt>
                <dd>
                  {card ? displayValue(value, card, locale) : "—"}
                  {showShares && value != null && (
                    <small>{((value / salesTotal) * 100).toFixed(1)}%</small>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {(hasNegativeSales || missingSales) && (
            <p className="overview-chart-note">
              {hasNegativeSales
                ? zh
                  ? "销量含负值，详见分项。"
                  : "Negative sales appear in the breakdown."
                : zh
                ? "部分分类销量缺失。"
                : "Some sales categories are unavailable."}
            </p>
          )}
          <p className="charging-strip" style={toneStyle("violet")}>
            <Zap size={16} aria-hidden />
            <span>
              {charging
                ? metricName(charging, locale)
                : zh
                ? "充电量"
                : "Charging volume"}
            </span>
            {charging && isDemoCard(charging) && <DemoTag locale={locale} />}
            <b>
              {charging
                ? displayValue(currentValue(charging), charging, locale)
                : "—"}
            </b>
          </p>
        </section>
        <section
          className="overview-chart-panel"
          aria-labelledby={`${chartId}-gross`}
        >
          <h2 id={`${chartId}-gross`}>
            <Coins size={15} aria-hidden />
            {zh ? "效益类" : "Gross Profit by Category"}
            {grossDemo && <DemoTag locale={locale} />}
          </h2>
          <dl className="gross-rows">
            {gross.map(({ key, label, value, card }) => {
              const loss = value !== null && value < 0;
              const span =
                value === null ? 0 : (Math.abs(value) / grossSpan) * 100;
              const width = Math.min(span, loss ? zero : 100 - zero);
              const left = loss ? zero - width : zero;
              return (
                <div key={key}>
                  <dt>
                    {card && <MetricIcon card={card} size={14} />}
                    <span className="gross-label">{label}</span>
                  </dt>
                  <dd className={loss ? "is-loss" : undefined}>
                    {card ? displayValue(value, card, locale) : "—"}
                    {card && isDemoCard(card) && (
                      <>
                        {" "}
                        <DemoTag locale={locale} />
                      </>
                    )}
                  </dd>
                  <div className="gross-track" aria-hidden="true">
                    {grossMin < 0 && <u style={{ left: `${zero}%` }} />}
                    {width > 0 && (
                      <i
                        className={loss ? "is-loss" : undefined}
                        style={{ left: `${left}%`, width: `${width}%` }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </dl>
          {grossReported.length > 0 && totalCard && (
            <p className="gross-foot">
              <span>
                {grossReported.length === gross.length
                  ? zh
                    ? "四项业务毛利合计"
                    : "Total gross profit"
                  : zh
                  ? "已报业务毛利小计"
                  : "Reported gross profit subtotal"}
              </span>
              <b>{displayValue(grossTotal, totalCard, locale)}</b>
            </p>
          )}
          {grossReported.length === 0 && (
            <p className="overview-chart-note">
              {zh ? "暂无已报毛利数据。" : "No reported gross profit."}
            </p>
          )}
        </section>
      </div>
      <TrendPanel
        cards={cards}
        locale={locale}
        headingId={`${chartId}-trend`}
        asof={data.asof}
        start={
          data.dim === "range"
            ? start
            : data.asof && Number.isFinite(Date.parse(data.asof))
            ? formatDay(Date.parse(data.asof) - 6 * dayMs)
            : undefined
        }
      />
    </div>
  );
}

/**
 * One topic section: a heading plus a card per metric, in the same visual
 * language as the overview tiles. Replaces the V1 report group so the topic
 * tabs and the overview read as one board.
 */
function TopicMetricGroup({
  overview,
  category,
  keys,
  locale,
  selectedKey,
  hint,
  onOpen,
}: {
  overview: AmoebaOverview;
  category: string;
  keys: string[];
  locale: Locale;
  selectedKey?: string;
  hint?: string;
  onOpen: (key: string) => void;
}) {
  const t = labels[locale];
  const { dim } = overview;
  const cards = keys
    .filter((key) => !isOffer(key))
    .map((key) => overview.metrics[key])
    .filter(Boolean);
  if (!cards.length) return null;
  return (
    <section
      className="topic-section"
      aria-label={t.sections[category] ?? category}
    >
      <div className="topic-section-head">
        <h2>
          <SectionIcon category={category} size={15} />
          {t.sections[category] ?? category}
        </h2>
        {hint && <span className="caption">{hint}</span>}
      </div>
      <div className="topic-grid" data-count={Math.min(cards.length, 4)}>
        {cards.map((card) => {
          const value = card.dims[dim];
          const money = card.format === "money";
          const number =
            money && locale === "en"
              ? displayValue(value, card, locale)
              : formatMetricValue(value, card.format, "", locale);
          const unit = money
            ? locale === "zh"
              ? "元"
              : ""
            : card.format === "percent"
            ? ""
            : card.unit;
          const note = locale === "zh" ? card.note_zh : card.note_en;
          return (
            <button
              type="button"
              key={card.metric_key}
              className="topic-card"
              style={toneStyle(toneOf(card.metric_key))}
              aria-pressed={
                selectedKey === undefined
                  ? undefined
                  : selectedKey === card.metric_key
              }
              onClick={() => onOpen(card.metric_key)}
            >
              <span className="topic-card-name">
                <MetricIcon card={card} size={15} />
                <span className="topic-label">{metricName(card, locale)}</span>
                {isDemoCard(card) && <DemoTag locale={locale} />}
                <ChevronRight size={13} aria-hidden />
              </span>
              <strong className="topic-card-value">
                {number}
                {value != null && unit && <small>{unit}</small>}
              </strong>
              <span className="topic-card-foot">
                <ChangePill
                  card={card}
                  dim={dim}
                  locale={locale}
                  neutral={card.category === "discount"}
                />
                {note && <span className="topic-card-note">{note}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The nine discount offers as a table: past about seven classes a table reads
 * better than more colours. Each row links to the metric; the share column
 * carries a bar so the mix is visible without a second chart.
 */
function OfferTable({
  overview,
  keys,
  locale,
  selectedKey,
  onOpen,
}: {
  overview: AmoebaOverview;
  keys: string[];
  locale: Locale;
  selectedKey?: string;
  onOpen: (key: string) => void;
}) {
  const t = labels[locale];
  const { dim } = overview;
  const rows = keys
    .filter((key) => isOffer(key) && overview.metrics[key])
    .map((key) => overview.metrics[key]);
  if (!rows.length) return null;
  const totalCard = overview.metrics.dis;
  const total = totalCard?.dims[dim] ?? null;
  const available = rows.flatMap((row) => {
    const value = row.dims[dim];
    return value == null ? [] : [{ value, example: isDemoCard(row) }];
  });
  const reported = available.filter(({ example }) => !example);
  const sum = available.reduce((subtotal, { value }) => subtotal + value, 0);
  const complete = available.length === 9;
  const hasExamples =
    available.some(({ example }) => example) || isDemoCard(totalCard);
  const mismatch = complete && total !== null && Math.abs(total - sum) > 0.01;
  const reconciled = complete && !mismatch && (!hasExamples || total !== null);
  const basis =
    reconciled && available.every(({ value }) => value >= 0)
      ? total ?? sum
      : null;
  const exampleShares = hasExamples && basis !== null && basis > 0;
  const subtotal = reconciled
    ? sum
    : reported.reduce((value, row) => value + row.value, 0);
  const share = (card: AmoebaMetricCard) => {
    const value = card.dims[dim];
    if (value == null || basis == null || basis <= 0) return null;
    return (value / basis) * 100;
  };
  const ordered = [...rows].sort(
    (a, b) => (b.dims[dim] ?? -Infinity) - (a.dims[dim] ?? -Infinity),
  );
  return (
    <table className="offer-table">
      <caption>{t.discMix}</caption>
      <thead>
        <tr>
          <th scope="col">{t.offerItem}</th>
          <th scope="col" className="offer-rule">
            {t.offerRule}
          </th>
          <th scope="col" className="num">
            {t[dim]}
          </th>
          <th scope="col" className="num">
            {exampleShares ? t.offerExampleShare : t.offerShare}
          </th>
        </tr>
      </thead>
      <tbody>
        {ordered.map((card) => {
          const pct = share(card);
          const note = locale === "zh" ? card.note_zh : card.note_en;
          return (
            <tr key={card.metric_key}>
              <th scope="row">
                <button
                  type="button"
                  aria-pressed={selectedKey === card.metric_key}
                  onClick={() => onOpen(card.metric_key)}
                >
                  {metricName(card, locale)}{" "}
                  <ValueSource card={card} dim={dim} locale={locale} />
                </button>
              </th>
              <td className="offer-rule">{note}</td>
              <td className="num">
                {displayValue(card.dims[dim], card, locale)}
              </td>
              <td className="num">
                {pct == null ? (
                  "—"
                ) : (
                  <span className="offer-share">
                    <span aria-hidden>
                      <i
                        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                      />
                    </span>
                    {pct.toFixed(1)}%
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
      {(reported.length > 0 || reconciled || !complete || mismatch) && (
        <tfoot>
          {(reported.length > 0 || reconciled) && (
            <tr>
              <th scope="row">
                {reconciled
                  ? hasExamples
                    ? t.offerExampleTotal
                    : t.offerTotal
                  : t.offerReported}
              </th>
              <td className="offer-rule" />
              <td className="num">
                {displayValue(subtotal, totalCard ?? ordered[0], locale)}
              </td>
              <td className="num">
                {basis != null && basis > 0 ? "100%" : "—"}
              </td>
            </tr>
          )}
          {(!complete || mismatch) && (
            <tr>
              <td className="offer-status" colSpan={4}>
                {mismatch ? t.offerMismatch : t.offerIncomplete}
              </td>
            </tr>
          )}
        </tfoot>
      )}
    </table>
  );
}

function EmployeeRanking({
  dept,
  period,
  locale,
  units,
  onSelect,
}: {
  dept: number | null;
  period: string;
  locale: Locale;
  units: AmoebaBusinessUnit[];
  onSelect: (id: number) => void;
}) {
  const result = useEmployeeRanking(dept, period);
  const t = labels[locale];
  return (
    <section className="rank">
      <h3>
        {t.employee} · {period}
      </h3>
      {result.loading ? (
        <PumpjackLoader />
      ) : result.error ? (
        <p className="empty" role="alert">
          {t.failed} <button onClick={result.reload}>{t.retry}</button>
        </p>
      ) : result.data?.length ? (
        <ol>
          {result.data.map((row, index) => {
            const station = units.find(
              (unit) => unit.department_id === row.department_id,
            );
            return (
              <li key={index}>
                <button
                  disabled={!station}
                  onClick={() => onSelect(row.department_id)}
                >
                  <small>{index + 1}</small>
                  <span>
                    {row.name} {station?.name}
                  </span>
                  <b>
                    {formatMetricValue(
                      row.amount,
                      "number",
                      locale === "zh" ? "元" : "CNY",
                      locale,
                    )}
                  </b>
                  <ChevronRight size={14} />
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="empty">{result.data ? t.noPay : t.unavailable}</p>
      )}
    </section>
  );
}

function RankLists({
  units,
  level,
  card,
  dim,
  values,
  locale,
  onSelect,
}: {
  units: AmoebaBusinessUnit[];
  level?: Level;
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  values: AmoebaOverview["unit_values"];
  locale: Locale;
  onSelect: (id: number) => void;
}) {
  const t = labels[locale];
  const value = (unit: AmoebaBusinessUnit) =>
    values?.[unit.department_id]?.[card.metric_key];
  // Direct reporting levels get a complete comparison. Deeper levels show ten reported values.
  const order = level ? levels.slice(levels.indexOf(level) + 1) : levels;
  const groups = order
    .map((tier) => ({ tier, rows: units.filter((u) => u.level === tier) }))
    .filter((group) => group.rows.length);
  return (
    <>
      <div className="section-head">
        <h2>{t.ranks}</h2>
        <span className="caption">
          {t[dim]} · {metricName(card, locale)}
          {card.unit && ` (${card.unit})`}
        </span>
      </div>
      <div className="rank-grid">
        {groups.map(({ tier, rows }) => {
          const complete =
            tier === order[0] || (!level && tier === groups[0].tier);
          const ranked = rows
            .filter((unit) => complete || value(unit) != null)
            .sort(
              (a, b) =>
                (value(b) ?? -Infinity) - (value(a) ?? -Infinity) ||
                a.department_id - b.department_id,
            );
          const max = ranked.reduce(
            (m, unit) => Math.max(m, Math.abs(value(unit) ?? 0)),
            0,
          );
          return (
            <section className="rank" key={tier}>
              <h3>
                {t[tier]} · {complete ? t.compare : t.top}
              </h3>
              {ranked.length ? (
                <ol>
                  {(complete ? ranked : ranked.slice(0, 10)).map((unit, i) => (
                    <li key={unit.department_id}>
                      <button onClick={() => onSelect(unit.department_id)}>
                        <small>{value(unit) == null ? "—" : i + 1}</small>
                        <span className="rank-name">
                          {unit.name}
                          {max > 0 && value(unit) != null && (
                            <i
                              aria-hidden
                              style={{
                                width: `${
                                  (100 * Math.abs(value(unit)!)) / max
                                }%`,
                              }}
                            />
                          )}
                        </span>
                        <b>{displayValue(value(unit), card, locale)}</b>
                        <ChevronRight size={14} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="empty">{t.noRank}</p>
              )}
            </section>
          );
        })}
      </div>
      {!groups.length && <p className="empty">{t.noUnits}</p>}
    </>
  );
}

function ScopedBoard({
  units,
  locale,
  reloadHierarchy,
  hierarchyFailed,
}: {
  units: AmoebaBusinessUnit[];
  locale: Locale;
  reloadHierarchy: () => void;
  hierarchyFailed: boolean;
}) {
  const t = labels[locale];
  const [drawerCard, setDrawer] = useState<AmoebaMetricCard | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const visibility = useBoardTree();
  const [selection, select] = useState<number | null>(null);
  const contentScroll = useRef<HTMLDivElement>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const { dim, asof, rangeStart, setDim } = useBoardPeriod();
  function selectUnit(id: number | null) {
    setDrawer(null);
    select(id);
    if (contentScroll.current) contentScroll.current.scrollTop = 0;
  }
  const [topic, setTopic] = useState<Topic>("core");
  const boards = useSharedBoards();
  const [sharedId, setSharedId] = useState<string | null>(null);
  const tabsId = useId();
  const tabStrip = useRef<HTMLDivElement>(null);
  const topicJump = useRef<HTMLButtonElement>(null);
  const [topicMenuOpen, setTopicMenuOpen] = useState(false);
  const [metricPath, setMetricPath] = useState<string[]>(["oil"]);
  const focus = useRef<HTMLElement>(null);
  const paths = useMemo(() => {
    const byId = new Map(units.map((u) => [u.department_id, u]));
    return new Map(
      units.map((unit) => {
        const path = [unit];
        let parent = unit.parent_id;
        while (parent != null) {
          const ancestor = byId.get(parent);
          if (!ancestor) break;
          path.unshift(ancestor);
          parent = ancestor.parent_id;
        }
        return [unit.department_id, path];
      }),
    );
  }, [units]);
  const roots = units.filter((unit) => unit.parent_id == null);
  const currentId =
    selection ?? (roots.length === 1 ? roots[0].department_id : null);
  const current = currentId == null ? undefined : paths.get(currentId)?.at(-1);
  const departments = visibility.data?.departments;
  const path = currentId == null ? [] : paths.get(currentId) ?? [];
  const legacyPath = [];
  if (currentId != null && !current) {
    const byId = new Map(
      (departments ?? []).map((node) => [node.department_id, node]),
    );
    let node = byId.get(currentId);
    while (node) {
      legacyPath.unshift(node);
      node = node.parent_id == null ? undefined : byId.get(node.parent_id);
    }
  }
  const crumbs = current ? path : legacyPath;
  const stationParent = current?.level === "station" ? path.at(-2) : undefined;
  const descendants = current
    ? units.filter(
        (unit) =>
          unit.department_id !== currentId &&
          paths
            .get(unit.department_id)
            ?.some((n) => n.department_id === currentId),
      )
    : currentId === null
    ? units
    : [];
  const overview = useBoardOverview({
    dept: currentId,
    dim,
    asof,
    rangeStart,
    includeUnitValues: topic !== "core" && current?.level !== "station",
  });
  // The source serves only part of the catalog; fill the rest with flagged examples.
  const data = useMemo(
    () => (overview.data ? withDemoFill(overview.data) : overview.data),
    [overview.data],
  );
  const groups = topicGroups(topic, data);
  const selected = metricPath.at(-1);
  const root = metricPath[0];
  const card =
    (selected &&
      groups.some((group) => group.metric_keys.includes(root)) &&
      data?.metrics[selected]) ||
    data?.metrics[groups[0]?.metric_keys[0] ?? ""];
  const trail =
    card && data
      ? selected === card.metric_key
        ? metricPath.filter((key) => data.metrics[key])
        : [card.metric_key]
      : [];
  const [lastBoards, setLastBoards] = useState(boards.data);
  const visibleBoards = boards.data ?? (boards.loading ? lastBoards : null);
  const shared = visibleBoards?.find((board) => board.id === sharedId);
  const tabs = [
    ...topics.map((key) => ({ key: String(key), label: t[key] })),
    ...(visibleBoards ?? []).map((board) => ({
      key: "shared-" + board.id,
      label:
        board.name === board.filename
          ? board.filename.replace(/\.html?$/i, "") || board.filename
          : board.name,
    })),
  ];
  const activeTab = shared ? "shared-" + shared.id : topic;
  const activeIndex = tabs.findIndex(({ key }) => key === activeTab);
  useEffect(() => {
    const strip = tabStrip.current;
    const selectedTab = strip?.querySelector('[aria-selected="true"]');
    if (!strip || !selectedTab) return;
    const track = strip.getBoundingClientRect();
    const tab = selectedTab.getBoundingClientRect();
    if (tab.left < track.left) strip.scrollLeft += tab.left - track.left;
    else if (tab.right > track.right)
      strip.scrollLeft += tab.right - track.right;
  }, [activeTab, tabs.length]);

  function changeTab(key: string) {
    setDrawer(null);
    if (contentScroll.current) contentScroll.current.scrollTop = 0;
    const next = topics.find((item) => item === key);
    if (!next) {
      setSharedId(key.slice("shared-".length));
      return;
    }
    setSharedId(null);
    setTopic(next);
    const nextGroups = topicGroups(next, data);
    const keys = nextGroups.flatMap((group) => group.metric_keys);
    if (!keys.includes(root))
      setMetricPath(
        selected && keys.includes(selected) ? [selected] : keys.slice(0, 1),
      );
  }
  function inspectMetric(key: string) {
    setMetricPath([key]);
    focus.current?.scrollIntoView?.({ block: "start" });
  }
  // Small sections (one or two cards each) fragment a topic into more headings
  // than metrics. Fold them into one headline row; keep the sections that carry
  // their own table or ranking, and the long operating list, on their own.
  const standalone = new Set(["ops", "pay", "discount"]);
  const headline = groups.filter((group) => !standalone.has(group.category));
  const sections = [
    ...(headline.length
      ? [
          {
            category: headline.length === 1 ? headline[0].category : "core",
            metric_keys: [
              ...new Set(headline.flatMap((group) => group.metric_keys)),
            ],
          },
        ]
      : []),
    ...groups.filter((group) => standalone.has(group.category)),
  ];
  const reportGroup = (group: (typeof groups)[number]) =>
    data && (
      <div className="report-group" key={group.category}>
        <TopicMetricGroup
          overview={data}
          keys={group.metric_keys}
          category={group.category}
          locale={locale}
          selectedKey={trail[0]}
          hint={t.viewMetric}
          onOpen={inspectMetric}
        />
        {group.category === "pay" && data.asof && (
          <EmployeeRanking
            key={refreshKey}
            dept={currentId}
            period={data.asof.slice(0, 7)}
            units={units}
            locale={locale}
            onSelect={selectUnit}
          />
        )}
        {group.category === "discount" && (
          <OfferTable
            overview={data}
            keys={group.metric_keys}
            locale={locale}
            selectedKey={card?.metric_key}
            onOpen={inspectMetric}
          />
        )}
      </div>
    );
  const demoDrawer = drawerCard && isDemoCard(drawerCard);
  const content = data && card && (
    <>
      {sections.map(reportGroup)}
      <section className="metric-focus" ref={focus} aria-label={t.metric}>
        <div className="focus-head">
          <div className="metric-crumbs" role="group" aria-label={t.metricPath}>
            {trail.map((key, index) => (
              <span key={key} className="metric-crumbs">
                {index > 0 && <ChevronRight size={13} aria-hidden />}
                {index === trail.length - 1 ? (
                  <strong aria-current="true">
                    {metricName(card, locale)}
                  </strong>
                ) : (
                  <button
                    onClick={() => setMetricPath(trail.slice(0, index + 1))}
                  >
                    {metricName(data.metrics[key], locale)}{" "}
                    <ValueSource
                      card={data.metrics[key]}
                      dim={dim}
                      locale={locale}
                    />
                  </button>
                )}
              </span>
            ))}
            <span className="caption">
              {crumbs.at(-1)?.name ?? t.scope} · {t[dim]} ·{" "}
              {displayValue(card.dims[dim], card, locale)}
            </span>
            <ValueSource card={card} dim={dim} locale={locale} />
          </div>
          <button className="focus-action" onClick={() => setDrawer(card)}>
            {t.linkedDetail}
            <ChevronRight size={14} aria-hidden />
          </button>
        </div>
        {Object.entries(metricLinks[card.metric_key] ?? {}).map(
          ([kind, keys]) => {
            const available = keys
              .map((key) => data.metrics[key])
              .filter(
                (child) =>
                  child &&
                  !trail.includes(child.metric_key) &&
                  !isOffer(child.metric_key),
              );
            if (!available.length) return null;
            const title = t[kind as keyof (typeof metricLinks)[string]];
            return (
              <div
                className="metric-links"
                key={kind}
                role="group"
                aria-label={title}
              >
                <h3>{title}</h3>
                {available.map((child) => (
                  <button
                    key={child.metric_key}
                    onClick={() => setMetricPath([...trail, child.metric_key])}
                  >
                    <MetricIcon card={child} size={14} />
                    {metricName(child, locale)}
                    <b>{displayValue(child.dims[dim], child, locale)}</b>
                    <ValueSource card={child} dim={dim} locale={locale} />
                    <ChevronRight size={12} aria-hidden />
                  </button>
                ))}
              </div>
            );
          },
        )}
      </section>
      {current?.level !== "station" &&
        descendants.length > 0 &&
        // Ranking units on invented figures would mislead; say so instead.
        (isDemoCard(card) ? (
          <div className="section-head">
            <h2>{t.ranks}</h2>
            <span className="caption">{t.demoNoRank}</span>
          </div>
        ) : (
          <RankLists
            units={descendants}
            level={current?.level}
            card={card}
            dim={dim}
            values={data?.unit_values}
            locale={locale}
            onSelect={selectUnit}
          />
        ))}
      <div className="section-head">
        <h2>
          {dim === "range" ? t.rangeTrend : t.trend} ·{" "}
          {metricName(card, locale)}
        </h2>
      </div>
      <div className="detail">
        <TrendExplorer
          cards={[card]}
          locale={locale}
          nameOf={(c) => metricName(c, locale)}
        />
      </div>
      {current?.level === "station" && (
        <>
          <div className="section-head">
            <h2>{t.details}</h2>
            <span>
              {metricName(card, locale)}
              {card.unit && ` (${card.unit})`}
            </span>
          </div>
          <div className="detail">
            <table>
              <thead>
                <tr>
                  <th>{t.period}</th>
                  <th>{t.value}</th>
                  <th>{t.reference}</th>
                </tr>
              </thead>
              <tbody>
                {(dim === "range" ? [dim, ...periods] : periods).map((p) => (
                  <tr key={p}>
                    <th scope="row">{t[p]}</th>
                    <td>{displayValue(card.dims[p], card, locale)}</td>
                    <td>
                      {t.change[p]} {comparison(card, p)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>{locale === "zh" ? card.note_zh : card.note_en}</p>
          </div>
        </>
      )}
    </>
  );
  return (
    <>
      <header className="board-header">
        <div className="mast">
          <h1>{t.title}</h1>
          {!shared && (
            <div className="controls">
              <BoardPeriodPicker />
              <OrganizationPicker
                departments={units.length ? units : departments ?? []}
                value={currentId}
                onSelect={selectUnit}
              />
              <Button
                className="refresh-button"
                aria-label={t.refresh}
                title={t.refresh}
                icon={<RefreshCw size={14} aria-hidden />}
                onClick={() => {
                  overview.reload();
                  reloadHierarchy();
                  visibility.reload();
                  if (boards.data) setLastBoards(boards.data);
                  boards.reload();
                  setRefreshKey((n) => n + 1);
                }}
              />
            </div>
          )}
        </div>
        {!shared && crumbs.length > 0 && (
          <nav className="path" aria-label={t.select}>
            {(roots.length !== 1 || !current) && (
              <button onClick={() => selectUnit(null)}>{t.scope}</button>
            )}
            {crumbs.map((node, i) => (
              <span key={node.department_id}>
                {(i > 0 || roots.length !== 1 || !current) && (
                  <ChevronRight size={12} aria-hidden />
                )}
                {node.department_id === currentId ? (
                  <strong aria-current="page">{node.name}</strong>
                ) : (
                  <button onClick={() => selectUnit(node.department_id)}>
                    {node.name}
                  </button>
                )}
              </span>
            ))}
          </nav>
        )}
        <div className="topics">
          <Dropdown
            autoFocus
            destroyOnHidden
            trigger={["click"]}
            placement="bottomLeft"
            overlayClassName="topic-menu-panel"
            getPopupContainer={(trigger) =>
              trigger.closest<HTMLElement>(".amoeba-v2") ?? document.body
            }
            open={topicMenuOpen}
            onOpenChange={setTopicMenuOpen}
            menu={{
              "aria-label": t.jumpTopic,
              selectable: true,
              selectedKeys: [activeTab],
              items: tabs.map(({ key, label }) => ({
                key,
                role: "menuitemradio",
                "aria-checked": key === activeTab,
                label: (
                  <span className="topic-menu-label">
                    <span>{label}</span>
                    {key === activeTab && <Check size={15} aria-hidden />}
                  </span>
                ),
              })),
              onClick: ({ key, domEvent }) => {
                domEvent.preventDefault();
                changeTab(key);
                topicJump.current?.focus({ preventScroll: true });
              },
            }}
          >
            <button
              type="button"
              ref={topicJump}
              className="topic-jump"
              aria-label={`${t.jumpTopic} · ${tabs[activeIndex].label}`}
              aria-haspopup="menu"
              aria-expanded={topicMenuOpen}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setTopicMenuOpen(true);
                }
              }}
            >
              <span>{tabs[activeIndex].label}</span>
              <ChevronDown size={14} aria-hidden />
            </button>
          </Dropdown>
          <div
            className="topic-strip"
            ref={tabStrip}
            role="tablist"
            aria-label={t.topics}
          >
            {tabs.map(({ key, label }, index) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={tabsId + key}
                aria-selected={key === activeTab}
                aria-controls={tabsId + "-panel"}
                tabIndex={key === activeTab ? 0 : -1}
                onClick={() => changeTab(key)}
                onKeyDown={(event) => {
                  let target;
                  if (event.key === "ArrowRight")
                    target = (index + 1) % tabs.length;
                  else if (event.key === "ArrowLeft")
                    target = (index + tabs.length - 1) % tabs.length;
                  else if (event.key === "Home") target = 0;
                  else if (event.key === "End") target = tabs.length - 1;
                  else return;
                  event.preventDefault();
                  changeTab(tabs[target].key);
                  document
                    .getElementById(tabsId + tabs[target].key)
                    ?.focus({ preventScroll: true });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="more-boards"
            aria-haspopup="dialog"
            onClick={() => setConfirmLeave(true)}
            aria-label={t.upload}
            title={t.upload}
          >
            <EllipsisVertical size={18} aria-hidden />
          </button>
          <div className="topic-pager">
            {!shared && (
              <button
                type="button"
                aria-label={t.print}
                title={t.print}
                onClick={() => window.print()}
              >
                <Printer size={15} aria-hidden />
              </button>
            )}
            <button
              type="button"
              aria-label={t.previousTopic}
              title={t.previousTopic}
              disabled={activeIndex === 0}
              onClick={() => changeTab(tabs[activeIndex - 1].key)}
            >
              <ChevronLeft size={15} aria-hidden />
            </button>
            <span role="status">
              <b>{activeIndex + 1}</b>/{tabs.length}
            </span>
            <button
              type="button"
              aria-label={t.nextTopic}
              title={t.nextTopic}
              disabled={activeIndex === tabs.length - 1}
              onClick={() => changeTab(tabs[activeIndex + 1].key)}
            >
              <ChevronRight size={15} aria-hidden />
            </button>
          </div>
          <span
            className="topic-progress"
            aria-hidden
            style={{ width: `${((activeIndex + 1) / tabs.length) * 100}%` }}
          />
        </div>
      </header>
      <div
        className={shared ? "board-content shared-content" : "board-content"}
        ref={contentScroll}
      >
        {boards.error && (
          <p role="alert">
            {t.shared} · {t.failed}{" "}
            <button onClick={boards.reload}>{t.retry}</button>
          </p>
        )}
        <div
          role="tabpanel"
          id={tabsId + "-panel"}
          aria-labelledby={tabsId + activeTab}
        >
          {shared ? (
            <SharedBoardView
              board={shared}
              key={shared.id + ":" + refreshKey}
            />
          ) : (
            <>
              {visibility.data?.restricted && (
                <p className="caption">{t.restricted}</p>
              )}
              {hierarchyFailed ? (
                <p role="alert">
                  {t.failed}{" "}
                  <button onClick={reloadHierarchy}>{t.retry}</button>
                </p>
              ) : overview.loading ? (
                <PumpjackLoader />
              ) : overview.error ? (
                <p role="alert">
                  {t.failed}{" "}
                  <button onClick={overview.reload}>{t.retry}</button>
                </p>
              ) : topic === "core" && data ? (
                <Overview
                  data={data}
                  locale={locale}
                  onMetric={(next, key) => {
                    changeTab(next);
                    setMetricPath([key]);
                  }}
                />
              ) : content ? (
                content
              ) : (
                <p className="empty">{t.noMetrics}</p>
              )}
            </>
          )}
        </div>
      </div>
      <Modal
        open={confirmLeave}
        title={t.leaveTitle}
        okText={t.leave}
        okButtonProps={{ href: "my-static-boards", "aria-label": t.leave }}
        cancelText={t.cancel}
        onCancel={() => setConfirmLeave(false)}
      >
        {t.leaveMessage}
      </Modal>
      {drawerCard && demoDrawer && (
        <Modal
          open
          title={
            <>
              {metricName(drawerCard, locale)} <DemoTag locale={locale} />
            </>
          }
          footer={null}
          onCancel={() => setDrawer(null)}
        >
          <p>{t.demoNoRank}</p>
          <TrendExplorer
            cards={[drawerCard]}
            locale={locale}
            nameOf={(item) => metricName(item, locale)}
          />
        </Modal>
      )}
      {drawerCard && !demoDrawer && (
        <MetricDrawer
          key={drawerCard.metric_key}
          metricKey={drawerCard.metric_key}
          dept={currentId}
          dim={dim}
          locale={locale}
          overviewCard={overview.data?.metrics[drawerCard.metric_key]}
          peerGroup={
            stationParent && {
              id: stationParent.department_id,
              name: stationParent.name,
            }
          }
          onSelectUnit={selectUnit}
          asof={asof}
          rangeStart={rangeStart}
          onDimChange={setDim}
          onClose={() => setDrawer(null)}
        />
      )}
    </>
  );
}

export default function BoardV2() {
  const locale = useBoardLocale();
  const hierarchy = useBusinessHierarchy();
  const [lastUnits, setLastUnits] = useState<AmoebaBusinessUnit[] | null>(null);
  const units = hierarchy.data ?? (hierarchy.loading ? lastUnits : null);
  return (
    <main className="amoeba-v2">
      <style>{styles}</style>
      {hierarchy.loading && !units ? (
        <PumpjackLoader />
      ) : (
        <ScopedBoard
          hierarchyFailed={!!hierarchy.error}
          units={units ?? []}
          locale={locale}
          reloadHierarchy={() => {
            setLastUnits(hierarchy.data);
            hierarchy.reload();
          }}
        />
      )}
    </main>
  );
}
