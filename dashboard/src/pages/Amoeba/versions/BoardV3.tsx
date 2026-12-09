import {
  Component,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button, Dropdown, Modal } from "antd";
import { useTranslation } from "react-i18next";
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ComposedChart,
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
import type { MetricSection } from "../../../api/modules/amoebaDesign";
import {
  queryDesignBinding,
  type BindingQuery,
  type BindingResult,
} from "../../../api/modules/amoebaDesignBindings";
import { BoardContentFrame } from "../design/frame/BoardContentFrame";
import boardTheme from "../index.module.less";
import BoardStateCard from "../BoardStateCard";
import { boardTabIcon, defaultTabIcon } from "../tabIcons";
import header from "./BoardHeader.module.less";
import { BusinessReport } from "./BusinessReport";
import { OilDemoPage } from "./OilDemoPage";
import { EnergyDemoPage } from "./EnergyDemoPage";
import brandMark from "../../../assets/amoeba-brand.png";
import { useTheme } from "../../../context/ThemeContext";
import { useResolvedServerTimezone } from "../../../hooks/useServerTimezone";
import { ApiResponseError } from "../../../api/responseError";
import type {
  ContentFilter,
  TabContentChapter,
  TabContentComponent,
} from "./tabContentTypes";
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
    chapters: "看板章节",
    switchChapter: "切换看板章节",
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
    underConstruction: "该业务看板正在建设中，敬请期待。",
    loadHint: "请重试以重新加载当前看板。",
    noEnabledTabs: "暂无可用业务页签",
    metricPath: "指标路径",
    parts: "指标构成",
    drivers: "相关经营指标",
    gross: "毛利来源",
    allocation: "按承担业务",
    linkedDetail: "走势与分站明细",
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
    chapters: "Board chapters",
    switchChapter: "Switch board chapter",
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
    underConstruction: "This dashboard is under construction.",
    loadHint: "Try again to reload this dashboard.",
    noEnabledTabs: "No enabled business tabs",
    metricPath: "Metric path",
    parts: "Components",
    drivers: "Related operating metrics",
    gross: "Sources of gross profit",
    allocation: "By funding business",
    linkedDetail: "Trend and station detail",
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
.amoeba-v3 {container-type:inline-size; display:flex; flex-direction:column; height:100%; box-sizing:border-box; width:100%; max-width:1640px; margin-inline:auto; color:var(--board-ink); font-variant-numeric:tabular-nums}
.amoeba-v3 h1,.amoeba-v3 h2,.amoeba-v3 h3,.amoeba-v3 p {margin:0}
.amoeba-v3 h1 {font-size:clamp(23px,2.4vw,34px);font-weight:700;line-height:1.2;letter-spacing:-.025em}
.amoeba-v3 h2 {font-size:17px;font-weight:650}.amoeba-v3 h3 {font-size:14px}
.amoeba-v3 .section-head {display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.amoeba-v3 .section-head {justify-content:space-between}
.amoeba-v3 .board-content {flex:1;min-height:0;overflow:auto;padding:10px clamp(10px,1.5cqw,22px) 44px}
.amoeba-v3 .board-content[aria-busy=true] {display:flex;flex-direction:column;padding-bottom:0}
.amoeba-v3 .board-content[aria-busy=true] > [role=tabpanel] {display:flex;flex:1;flex-direction:column}
.amoeba-v3 .board-content[data-frame=true] {display:flex;flex-direction:column;overflow:hidden;padding-bottom:0}
.amoeba-v3 .board-content[data-frame=true] > [role=tabpanel] {display:flex;flex:1;flex-direction:column;min-height:0}
.amoeba-v3 .board-content[data-frame=true] iframe {flex:1 1 0;min-height:0}
.amoeba-v3 .shared-content {display:flex;flex-direction:column;overflow:hidden;padding:0}
.amoeba-v3 .shared-content > [role=tabpanel] {display:flex;flex:1;flex-direction:column;min-height:0;min-width:0}
.amoeba-v3 .shared-content iframe {flex:1;min-height:0;width:100%;height:100%;box-sizing:border-box}
.amoeba-v3 .design-tab-heading {padding:0 1px 10px}
.amoeba-v3 .bound-sections {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
.amoeba-v3 .bound-section {grid-column:1/-1;min-width:0}
.amoeba-v3 .bound-section[data-width=half] {grid-column:span 1}
.amoeba-v3 .bound-section .topic-headline {margin:0}
.amoeba-v3 .bound-section[data-width=half] .topic-grid {grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr))}
@container (max-width:680px) {.amoeba-v3 .bound-section[data-width=half] {grid-column:1/-1}}
.amoeba-v3 .binding-chapters {display:grid;gap:22px}
.amoeba-v3 .chapter-navigation {display:flex;flex-wrap:wrap;gap:8px}
.amoeba-v3 .chapter-navigation button[aria-pressed=true] {color:var(--board-brand);border-color:var(--board-brand);background:var(--board-brand-soft)}
.amoeba-v3 .binding-chapters > section > h2 {margin-block:0 10px}
.amoeba-v3 .binding-component {padding:14px;border:1px solid var(--board-line);background:var(--board-card);border-radius:12px}
.amoeba-v3 .binding-component > h3 {margin-block:0 10px}
.amoeba-v3 .binding-calendar-header {display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
.amoeba-v3 .binding-calendar {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.amoeba-v3 .binding-calendar > strong {font-size:11px;text-align:center}
.amoeba-v3 .binding-calendar button {min-width:0;display:grid;gap:3px;text-align:start;padding:6px;border:1px solid var(--board-line);background:var(--board-soft);border-radius:6px}
.amoeba-v3 .binding-calendar time {font-size:10px;overflow-wrap:anywhere}
.amoeba-v3 .binding-calendar b {overflow-wrap:anywhere;font-size:11px}
.amoeba-v3 .binding-component button[aria-pressed=true] {color:var(--board-brand);border-color:var(--board-brand);background:var(--board-brand-soft)}
.amoeba-v3 .binding-table {overflow-x:auto}
.amoeba-v3 .binding-table table {width:100%;border-collapse:collapse;text-align:start}
.amoeba-v3 .binding-table :is(th,td) {padding:8px;border-bottom:1px solid var(--board-line);text-align:start}
.amoeba-v3.frame-surface {height:auto;overflow:visible;padding:0;background:transparent}
.amoeba-v3 .board-frame-main {padding-bottom:12px}
.amoeba-v3[data-density=compact] :is(.topic-workspace-panel,.overview-lead,.metric-pair) {padding-block:8px}
.amoeba-v3[data-density=compact] :is(.overview,.topic-workspace,.overview-charts) {gap:8px}
.amoeba-v3 div.overview-kpi {cursor:default}
.amoeba-v3 div.overview-kpi:hover .kpi-label {color:inherit;text-decoration:none}
.amoeba-v3 .report-date-note {display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;margin:0 1px 8px;padding:7px 12px;background:var(--board-soft);border:1px solid var(--board-line);border-radius:8px;font-size:13px;color:var(--board-ink-2)}
.amoeba-v3 .report-date-note button {border:0;background:transparent;color:var(--board-brand);font:inherit;font-weight:600;cursor:pointer;padding:2px 0}
.amoeba-v3 .overview {display:grid;gap:14px;padding:2px 1px 0}
.amoeba-v3 .overview-lead {display:grid;grid-template-columns:auto 1fr;align-items:center;gap:22px;padding:15px 20px;background:linear-gradient(100deg,var(--board-brand-soft),var(--board-card) 46%);border:1px solid var(--board-line);border-inline-start:4px solid var(--board-brand);border-radius:12px;box-shadow:var(--board-shadow)}
.amoeba-v3 .overview-lead header {display:grid;gap:3px;border-inline-end:1px solid var(--board-brand-line);padding-inline-end:22px}
.amoeba-v3 .overview-lead h2 {display:flex;align-items:center;gap:7px;color:var(--board-brand);font-size:15px}
.amoeba-v3 .overview-lead h2 > svg {flex:none}
.amoeba-v3 .overview-lead time {font-size:12px;white-space:nowrap}
.amoeba-v3 .overview-lead p {font-size:15px;line-height:1.8;text-wrap:pretty;color:var(--board-ink-2)}
.amoeba-v3 .overview-lead strong {color:var(--board-ink);font-weight:650;white-space:nowrap}
.amoeba-v3 .overview-lead .lead-rise {color:var(--board-up);font-weight:650}
.amoeba-v3 .overview-lead .lead-fall {color:var(--board-down);font-weight:650}

.amoeba-v3 .overview-kpis h2,.amoeba-v3 .overview-chart-panel > h2 {display:flex;align-items:center;gap:7px;margin:0 0 8px;font-size:15px}
.amoeba-v3 .overview-kpis h2::after {content:"";height:1px;background:var(--board-line);flex:1;margin-inline-start:4px}
.amoeba-v3 :is(.overview-kpis,.overview-chart-panel) h2 > svg {flex:none;color:var(--board-brand)}
.amoeba-v3 .kpi-spread {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,248px),1fr));gap:10px}
.amoeba-v3 .metric-pair {--tone:var(--board-chart);min-width:0;display:flex;flex-direction:column;gap:9px;padding:13px 14px 10px;border:1px solid color-mix(in srgb,var(--tone) 30%,var(--board-line));border-radius:11px;background:linear-gradient(120deg,color-mix(in srgb,var(--tone) 8%,var(--board-card)),var(--board-card) 85%);overflow:hidden}
.amoeba-v3 .pair-values {display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);align-items:stretch}
.amoeba-v3 .pair-values:has(> :only-child) {grid-template-columns:minmax(0,1fr)}
.amoeba-v3 .overview-kpi {display:flex;flex-direction:column;align-items:start;min-width:0;gap:5px;text-align:start;color:var(--board-ink);font:inherit;cursor:pointer;border:0;background:none;padding:2px 5px 2px 0;border-radius:3px}
.amoeba-v3 .overview-kpi:hover .kpi-label {color:var(--tone);text-decoration:underline;text-underline-offset:3px}
.amoeba-v3 .overview-kpi:focus-visible {outline:2px solid var(--tone);outline-offset:1px}
.amoeba-v3 .overview-kpi-name {display:flex;flex-wrap:wrap;align-items:center;gap:3px 5px;font-size:13px;line-height:1.35;font-weight:600}
.amoeba-v3 .featured .overview-kpi-name {color:color-mix(in srgb,var(--tone) 76%,var(--board-ink));font-size:16px;font-weight:700}
.amoeba-v3 .overview-kpi-name svg {flex:none}
.amoeba-v3 .overview-kpi-value {font-size:clamp(18px,1.8cqw,26px);font-weight:675;letter-spacing:-.035em;line-height:1.15;overflow-wrap:anywhere}
.amoeba-v3 .featured .overview-kpi-value {font-size:clamp(26px,2.65cqw,40px);font-weight:720}
.amoeba-v3 .overview-kpi-value small {margin-inline-start:4px;font-size:12px;font-weight:500;letter-spacing:0;color:var(--board-muted)}
.amoeba-v3 .overview-kpi.compact {align-self:end;align-content:start;border-inline-start:1px solid color-mix(in srgb,var(--tone) 26%,var(--board-line));padding-inline-start:12px;margin-inline-start:4px;border-radius:0}
.amoeba-v3 .kpi-context {display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;font-size:11px;color:var(--board-muted)}
.amoeba-v3 .kpi-context > span {display:inline-flex;align-items:baseline;gap:4px}
.amoeba-v3 .kpi-context b {font-size:12px;font-weight:600;color:var(--board-ink-2)}
.amoeba-v3 .kpi-history {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:end;gap:8px;margin-top:auto;border-top:1px solid color-mix(in srgb,var(--tone) 18%,var(--board-line-2));padding-top:5px}
.amoeba-v3 .kpi-history small {padding-bottom:2px;color:var(--board-muted);font-size:10px}
.amoeba-v3 .kpi-history .kpi-spark {margin:0 0 -2px;height:32px}
.amoeba-v3 .change-pill {display:inline-flex;align-items:center;gap:3px;align-self:start;padding:2px 7px;border-radius:999px;font-size:12px;font-weight:600;line-height:1.5;white-space:nowrap}
.amoeba-v3 .change-pill > svg {flex:none}
.amoeba-v3 .change-pill.rise {color:#9c2222;background:#fcebeb}
.amoeba-v3 .change-pill.fall {color:#0b5f4a;background:#e1f5ee}
.amoeba-v3 .change-pill.flat {color:var(--board-muted);background:var(--board-track)}
.amoeba-v3 .change-pill small {font-weight:500;opacity:.78}
[data-theme=dark] .amoeba-v3 .change-pill.rise {color:#f6a9a2;background:#3d2020}
[data-theme=dark] .amoeba-v3 .change-pill.fall {color:#7fd8bb;background:#17352c}
.amoeba-v3 .kpi-spark {height:30px;margin:1px -2px -1px}
.amoeba-v3 .metric-pair .change-pill {width:fit-content;max-width:100%;white-space:normal;padding:1px 5px;font-size:11px}
.amoeba-v3 .demo-tag {flex:none;padding:0 5px;border:1px solid var(--board-line);border-radius:4px;background:var(--board-pill);color:var(--board-hint);font-size:10px;font-weight:600;letter-spacing:.02em}

/* --- the three analysis panels ------------------------------------------ */
.amoeba-v3 .overview-charts {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px;align-items:stretch}
.amoeba-v3 .overview-chart-panel {min-width:0;display:flex;flex-direction:column;padding:13px 13px 12px;background:var(--board-card);border:1px solid var(--board-line-2);border-radius:11px;box-shadow:var(--board-shadow)}
.amoeba-v3 .overview-chart-panel :is(h2 > svg) {box-sizing:content-box;padding:5px;border-radius:50%;background:var(--board-brand);color:#fff}
.amoeba-v3 .overview-charts h2 {margin-bottom:10px}
.amoeba-v3 .overview-chart-panel > h2 small {margin-inline-start:auto;font-size:11px;font-weight:500;color:var(--board-hint)}
.amoeba-v3 .mix-body {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:clamp(8px,1.2cqw,17px);margin-block:8px 13px}
.amoeba-v3 .mix-total {display:grid;place-items:center;position:relative;width:clamp(90px,10cqw,145px);aspect-ratio:1;background:var(--board-track);border-radius:50%}
.amoeba-v3 .mix-total::before {content:"";position:absolute;inset:9px;border-radius:inherit;background:var(--board-card)}
.amoeba-v3 .mix-total > div {position:relative;display:grid;text-align:center;gap:3px}
.amoeba-v3 .mix-total b {font-size:clamp(16px,1.7cqw,23px);font-weight:720;letter-spacing:-.045em;line-height:1}
.amoeba-v3 .mix-total small {max-width:8ch;margin-inline:auto;font-size:10px;line-height:1.15;color:var(--board-muted)}
.amoeba-v3 .mix-total b small {font-size:10px;font-weight:600;letter-spacing:0}
.amoeba-v3 .mix-legend {display:grid;gap:7px;margin:0}
.amoeba-v3 .mix-legend > div {display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:4px;font-size:12px}
.amoeba-v3 .mix-legend i {width:7px;height:7px;flex:none;border-radius:2px;background:var(--tone)}
.amoeba-v3 .mix-legend dt {display:flex;align-items:center;gap:5px;min-width:0;line-height:1.15;color:var(--board-muted);overflow-wrap:anywhere}
.amoeba-v3 .mix-legend dd {margin:0;font-weight:660;text-align:end}
.amoeba-v3 .mix-legend dd small {margin-inline-start:5px;font-size:10px;font-weight:500;color:var(--board-muted)}
.amoeba-v3 .charging-strip {display:flex;align-items:center;gap:6px;margin-top:4px;padding:8px 0 0;border-top:1px solid var(--board-line);font-size:12px}
.amoeba-v3 .charging-strip > svg {flex:none;color:var(--tone-violet)}
.amoeba-v3 .charging-strip span {color:var(--board-muted)}
.amoeba-v3 .charging-strip b {margin-inline-start:auto;font-size:16px;font-weight:650;white-space:nowrap}

/* gross profit: diverging bars on a shared zero axis */
.amoeba-v3 .gross-rows {display:grid;gap:0;margin:0}
.amoeba-v3 .gross-rows > div {display:grid;grid-template-columns:minmax(72px,1fr) minmax(35px,1.6fr) minmax(72px,1fr);align-items:center;gap:5px;min-height:31px;font-size:12px}
.amoeba-v3 .gross-rows dt {display:flex;align-items:center;gap:6px;min-width:0;color:var(--board-muted);--tone:var(--board-hint)}
.amoeba-v3 .gross-rows dt > .gross-label {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v3 .gross-rows dd {grid-column:3;grid-row:1;margin:0;text-align:end;font-weight:650;font-variant-numeric:tabular-nums}
.amoeba-v3 .gross-rows dd.is-loss {color:var(--board-up)}
.amoeba-v3 .gross-track {grid-column:2;grid-row:1;position:relative;align-self:stretch}
.amoeba-v3 .gross-track > i {position:absolute;top:50%;transform:translateY(-50%);height:11px;background:var(--tone-blue);border-radius:2px}
.amoeba-v3 .gross-track > i.is-loss {background:var(--board-up)}
.amoeba-v3 .gross-track > u {position:absolute;inset-block:0;width:1px;background:var(--board-ink-2);opacity:.42;z-index:1}
.amoeba-v3 .gross-foot {display:flex;justify-content:space-between;gap:8px;margin-top:8px;padding-top:6px;border-top:1px solid var(--board-line);font-size:11px;color:var(--board-muted)}
.amoeba-v3 .gross-foot b {color:var(--board-ink);font-weight:650}

/* trend */
.amoeba-v3 .trend-head {display:grid;gap:5px;margin-bottom:5px}
.amoeba-v3 .trend-head h2 {display:flex;align-items:center;gap:7px;margin:0;font-size:15px}
.amoeba-v3 .trend-picker {display:flex;gap:3px;flex-wrap:wrap}
.amoeba-v3 .trend-picker button {display:inline-flex;align-items:center;gap:5px;padding:2px 5px;min-height:24px;font:inherit;font-size:11px;font-weight:600;color:var(--board-muted);background:var(--board-card);border:1px solid var(--board-line);border-radius:5px;cursor:pointer}
.amoeba-v3 .trend-picker button:hover {border-color:var(--tone);color:var(--tone)}
.amoeba-v3 .trend-picker button[aria-pressed=true] {color:#fff;background:var(--tone);border-color:transparent}
.amoeba-v3 .trend-picker button[aria-pressed=true]:focus-visible {outline-color:var(--board-ink)}
.amoeba-v3 .trend-meta {display:flex;align-items:baseline;gap:2px 8px;flex-wrap:wrap;margin-bottom:2px;color:var(--board-muted);font-size:11px}
.amoeba-v3 .trend-meta b {color:var(--board-ink);font-size:15px;font-weight:700;letter-spacing:-.03em}
.amoeba-v3 .trend-legend {display:flex;align-items:center;gap:4px;color:var(--board-muted)}
.amoeba-v3 .trend-legend::before {content:"";width:12px;border-top:2px dashed var(--board-ink-2)}
.amoeba-v3 .trend-plot {min-width:0;height:157px;margin-inline:-6px}
.amoeba-v3 .detail-trend-panel {flex:1;gap:5px}
.amoeba-v3 .detail-trend-panel .trend-head {margin:0 0 3px;padding-bottom:9px;border-bottom:1px solid var(--board-line)}
.amoeba-v3 .detail-trend-panel .trend-head h2 {font-size:16px}
.amoeba-v3 .detail-trend-panel .trend-head svg {color:var(--tone)}
.amoeba-v3 .detail-trend-panel .trend-meta {font-size:12px;gap:4px 12px}
.amoeba-v3 .detail-trend-panel .trend-plot {flex:1 0 186px;min-height:186px}
.amoeba-v3 .finance .detail-trend-panel .trend-plot {flex-basis:140px;min-height:140px}
.amoeba-v3 .trend-tip {padding:7px 10px;background:var(--board-card);border:1px solid var(--board-line);border-radius:8px;box-shadow:0 6px 18px rgba(60,40,20,.14);font-size:12px}
.amoeba-v3 .trend-tip p {color:var(--board-muted);margin-bottom:2px}
.amoeba-v3 .trend-tip b {font-size:14px;font-weight:650}
.amoeba-v3 .overview-chart-note {margin-top:8px;color:var(--board-muted);font-size:12px}
@container (max-width:780px) {
  .amoeba-v3 .kpi-spread {grid-template-columns:minmax(0,1fr)}
  .amoeba-v3 .metric-pair {display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:4px 12px;padding:10px 13px}
  .amoeba-v3 .pair-values {grid-row:span 2}
  .amoeba-v3 .kpi-history {margin:0}
  .amoeba-v3 .featured .overview-kpi-value {font-size:26px}
  .amoeba-v3 .overview-kpi.compact {align-self:center}
}
@container (max-width:900px) {
  .amoeba-v3 .overview-charts {grid-template-columns:repeat(2,minmax(0,1fr))}
  .amoeba-v3 .overview-trend-panel {grid-column:1 / -1}
  .amoeba-v3 .trend-plot {height:166px}
}
@container (max-width:620px) {
  .amoeba-v3 .overview-charts {grid-template-columns:minmax(0,1fr)}
}
@container (max-width:560px) {
  .amoeba-v3 .overview {gap:11px}
  .amoeba-v3 .overview-lead {grid-template-columns:1fr;gap:7px;padding:12px 14px}
  .amoeba-v3 .overview-lead header {display:flex;align-items:center;justify-content:space-between;border:0;padding:0}
  .amoeba-v3 .overview-lead p {font-size:14px}
.amoeba-v3 .metric-pair {display:flex;gap:6px}
  .amoeba-v3 .overview-kpi-name {font-size:12px}
  .amoeba-v3 .featured .overview-kpi-name {font-size:14px}
  .amoeba-v3 .kpi-history .kpi-spark {height:20px}
  .amoeba-v3 .kpi-context {gap:2px 8px}
}
.amoeba-v3 .topic-section {margin:16px 0}
.amoeba-v3 .topic-workspace {display:grid;gap:14px;align-items:stretch;margin:14px 0}
.amoeba-v3 .topic-workspace[data-has-side=true] {grid-template-columns:minmax(0,1.55fr) minmax(0,1fr)}
.amoeba-v3 .topic-workspace.finance[data-has-side=true] {grid-template-columns:repeat(2,minmax(0,1fr))}
.amoeba-v3 .topic-workspace-column {min-width:0;display:flex;flex-direction:column;gap:14px}
.amoeba-v3 .topic-workspace-panel {min-width:0;flex:1;padding:14px 16px;background:var(--board-card);border:1px solid var(--board-line);border-radius:12px}
.amoeba-v3 .topic-workspace-panel .report-group,.amoeba-v3 .topic-workspace-panel .topic-section {margin:0}
.amoeba-v3 .topic-workspace-panel .report-group + .report-group {margin-top:12px}
.amoeba-v3 .topic-workspace-panel .topic-ledger {min-width:370px}
.amoeba-v3 .topic-workspace-panel .topic-ledger-compact {min-width:285px}
.amoeba-v3 .topic-workspace-panel .offer-table {margin-top:0;border:0;box-shadow:none}
.amoeba-v3 .topic-workspace-panel .offer-table caption {caption-side:top;border-bottom:1px solid var(--board-line);font-size:16px;padding:0 0 10px}
.amoeba-v3 .topic-workspace-panel .topic-section-head {border-bottom:1px solid var(--board-line);padding-bottom:9px}
.amoeba-v3 .topic-workspace-panel .topic-section-head::after {display:none}
.amoeba-v3 .topic-workspace-panel .offer-table td:last-child {min-width:125px}
.amoeba-v3 .topic-headline .topic-card {padding:18px 16px;min-height:112px}
.amoeba-v3 .topic-headline .topic-card-value {font-size:clamp(24px,3cqw,39px)}
.amoeba-v3 .topic-headline .topic-card-name {font-size:15px}
.amoeba-v3 .topic-headline .topic-card-name > svg:first-child {flex:none;color:var(--tone)}
.amoeba-v3 .topic-headline .topic-card-budget {grid-area:budget;border-inline-start:1px solid var(--board-line);align-self:center;padding-inline-start:12px;font-size:12px;color:var(--board-muted)}
.amoeba-v3 .topic-headline .topic-card-budget b {display:block;color:var(--board-brand);font-size:clamp(18px,2.2cqw,28px);font-variant-numeric:tabular-nums}
.amoeba-v3 .topic-headline .topic-card:has(.topic-card-budget) {grid-template-areas:"name budget" "value budget" "foot budget";grid-template-columns:minmax(0,1fr) auto}
.amoeba-v3 .topic-headline .topic-card:has(.topic-card-budget) .topic-card-name {grid-area:name}
.amoeba-v3 .topic-headline .topic-card:has(.topic-card-budget) .topic-card-value {grid-area:value}
.amoeba-v3 .topic-headline .topic-card:has(.topic-card-budget) .topic-card-foot {grid-area:foot}
.amoeba-v3 .topic-headline .topic-card:has(.topic-hero-icon) {grid-template-areas:"icon name" "icon value" "icon foot";grid-template-columns:auto minmax(0,1fr);column-gap:14px}
.amoeba-v3 .topic-headline .topic-card:has(.topic-hero-icon):has(.topic-card-budget) {grid-template-areas:"icon name budget" "icon value budget" "icon foot budget";grid-template-columns:auto minmax(0,1fr) auto}
.amoeba-v3 .topic-headline .topic-hero-icon {grid-area:icon;align-self:center;display:grid;place-items:center;width:clamp(36px,4.6cqw,62px);aspect-ratio:1;border-radius:50%;background:color-mix(in srgb,var(--tone) 15%,var(--board-card));color:var(--tone)}
.amoeba-v3 .topic-headline .topic-card:has(.topic-hero-icon) .topic-card-name {grid-area:name}
.amoeba-v3 .topic-headline .topic-card:has(.topic-hero-icon) .topic-card-value {grid-area:value}
.amoeba-v3 .topic-headline .topic-card:has(.topic-hero-icon) .topic-card-foot {grid-area:foot}
.amoeba-v3 .topic-headline .topic-card-discount .topic-card-budget b {color:var(--board-ink)}
.amoeba-v3 .topic-ledger-compact {width:100%;border-collapse:collapse;font-size:13px}
.amoeba-v3 .topic-ledger-compact :is(th,td):first-child {width:45%;min-width:132px}
.amoeba-v3 .topic-ledger-compact :is(th,td):last-child {white-space:nowrap;text-align:end}
.amoeba-v3 .topic-ledger-compact button {padding:0}
@container (max-width:410px) {.amoeba-v3 .topic-headline .topic-card:has(.topic-hero-icon) {gap:5px 8px}.amoeba-v3 .topic-ledger-compact :is(th,td) {padding:6px}}
.amoeba-v3 .topic-rank-strip .rank-grid {grid-template-columns:minmax(0,1fr)}
.amoeba-v3 .topic-rank-strip .rank ol {display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;padding:9px 12px}
.amoeba-v3 .topic-rank-strip .rank li + li {border-top:0}
.amoeba-v3 .topic-rank-strip .rank button {height:100%;padding:8px;border-radius:8px;background:var(--board-soft)}
@container (max-width:860px) {.amoeba-v3 .topic-workspace[data-has-side=true],.amoeba-v3 .topic-workspace.finance[data-has-side=true] {grid-template-columns:minmax(0,1fr)}}
.amoeba-v3 .topic-section-head {display:flex;align-items:center;gap:9px;margin:0 0 10px}
.amoeba-v3 .topic-section-head h2 {display:flex;align-items:center;gap:7px;font-size:15px}
.amoeba-v3 .topic-section-head h2 > svg {flex:none;color:var(--board-brand)}
.amoeba-v3 .topic-section-head::after {content:"";flex:1;height:1px;background:var(--board-line)}
.amoeba-v3 .topic-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(222px,100%),1fr));gap:10px}
.amoeba-v3 .topic-ledger-wrap {overflow-x:auto;border:1px solid var(--board-line);border-radius:10px;background:var(--board-card)}
.amoeba-v3 .topic-ledger {width:100%;min-width:500px;border-collapse:collapse;table-layout:auto;font-size:13px}
.amoeba-v3 .topic-ledger :is(th,td) {padding:6px 12px;border-bottom:1px solid var(--board-line)}
.amoeba-v3 .topic-ledger thead th {background:var(--board-soft);color:var(--board-muted);text-align:start;font-size:12px;white-space:nowrap}
.amoeba-v3 .topic-ledger tbody tr:last-child > * {border-bottom:0}
.amoeba-v3 .topic-ledger tbody tr:is(:hover,:focus-within) {background:var(--board-soft)}
.amoeba-v3 .topic-ledger .topic-ledger-value {text-align:end;white-space:nowrap;font-variant-numeric:tabular-nums}
.amoeba-v3 .topic-ledger .topic-ledger-trend {width:94px}
.amoeba-v3 .topic-ledger .kpi-spark {height:22px;min-width:72px;margin:0}
.amoeba-v3 .topic-ledger button {display:flex;align-items:center;gap:6px;min-height:30px;border:0;border-radius:4px;background:none;font:inherit;font-weight:600;color:var(--board-ink);text-align:start;cursor:pointer}
.amoeba-v3 .topic-ledger button:is(:hover,[aria-pressed=true]) {color:var(--board-brand)}
.amoeba-v3 .topic-ledger button svg {flex:none}
/* A short section must not leave one lonely card beside a wide gap. */
.amoeba-v3 .topic-grid[data-count="1"] {grid-template-columns:minmax(0,min(100%,360px))}
.amoeba-v3 .topic-grid[data-count="2"] {grid-template-columns:repeat(2,minmax(0,1fr))}
.amoeba-v3 .topic-grid[data-count="3"] {grid-template-columns:repeat(3,minmax(0,1fr))}
@container (max-width:680px) {
  .amoeba-v3 .topic-grid[data-count="3"] {grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container (max-width:460px) {
  .amoeba-v3 .topic-grid,.amoeba-v3 .topic-grid[data-count="2"],.amoeba-v3 .topic-grid[data-count="3"] {grid-template-columns:minmax(0,1fr)}
}
.amoeba-v3 .topic-card {position:relative;min-width:0;display:grid;align-content:start;gap:7px;padding:13px 14px 12px;overflow:hidden;text-align:start;font:inherit;color:var(--board-ink);background:var(--board-card);border:1px solid var(--board-line);border-radius:11px;box-shadow:var(--board-shadow);cursor:pointer;transition:border-color .16s,box-shadow .16s,transform .16s}
.amoeba-v3 .topic-card::before {content:"";position:absolute;inset-inline:0;top:0;height:3px;background:var(--tone)}
.amoeba-v3 .topic-card:is(:hover,:focus-visible) {border-color:var(--tone);box-shadow:0 5px 16px rgba(120,84,40,.11);transform:translateY(-1px)}
.amoeba-v3 .topic-card:focus-visible {outline:2px solid var(--board-brand);outline-offset:-2px}
.amoeba-v3 .topic-card[aria-pressed=true] {border-color:var(--tone);box-shadow:0 0 0 1px var(--tone) inset}
.amoeba-v3 .topic-card-name {display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;line-height:1.4;color:var(--board-ink-2)}
.amoeba-v3 .topic-card-name > .topic-label {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v3 .topic-card-name > svg:last-child {margin-inline-start:auto;flex:none;color:var(--board-hint)}
.amoeba-v3 .topic-card-value {display:flex;align-items:baseline;flex-wrap:wrap;gap:4px;font-size:clamp(18px,1.9cqw,24px);line-height:1.1;font-weight:650;letter-spacing:-.04em}
.amoeba-v3 .topic-card-value small {font-size:12px;font-weight:500;letter-spacing:0;color:var(--board-muted)}
.amoeba-v3 .topic-card-foot {display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--board-muted)}
.amoeba-v3 .topic-card-note {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amoeba-v3 .offer-table {width:100%;margin-top:10px;border-collapse:separate;border-spacing:0;background:var(--board-card);border:1px solid var(--board-line);border-radius:11px;overflow:hidden;box-shadow:var(--board-shadow);font-size:13px}
.amoeba-v3 .offer-table caption {padding:11px 14px 2px;text-align:start;font-weight:650;color:var(--board-ink)}
.amoeba-v3 .offer-table :is(th,td) {padding:8px 14px;text-align:start;border-bottom:1px solid var(--board-line-2);white-space:nowrap}
.amoeba-v3 .offer-table thead th {font-size:12px;font-weight:600;color:var(--board-muted);background:var(--board-soft)}
.amoeba-v3 .offer-table .num {text-align:end;font-variant-numeric:tabular-nums}
.amoeba-v3 .offer-table tbody tr:hover {background:var(--board-soft)}
.amoeba-v3 .offer-table tbody tr:last-child :is(th,td) {border-bottom:0}
.amoeba-v3 .offer-table tfoot :is(th,td) {font-weight:650;background:var(--board-soft);border-top:1px solid var(--board-line);border-bottom:0}
.amoeba-v3 .offer-table button {padding:0;border:0;background:none;font:inherit;font-weight:600;color:var(--board-ink);cursor:pointer;text-align:start}
.amoeba-v3 .offer-table button:hover,.amoeba-v3 .offer-table button[aria-pressed=true] {color:var(--board-brand)}
.amoeba-v3 .offer-rule {font-size:12px;color:var(--board-muted);white-space:normal}
.amoeba-v3 .offer-share {display:flex;align-items:center;justify-content:flex-end;gap:8px}
.amoeba-v3 .offer-share > span {width:clamp(48px,9cqw,110px);height:6px;border-radius:3px;background:var(--board-track);overflow:hidden}
.amoeba-v3 .offer-share > span > i {display:block;height:100%;border-radius:3px;background:var(--tone-blue)}
@container (max-width:620px) {.amoeba-v3 .offer-table .offer-rule {display:none}}
.amoeba-v3 .report-group {margin:14px 0;min-width:0}
.amoeba-v3 .report-group > .rank {margin-top:12px}
.amoeba-v3 .metric-focus {scroll-margin-block-start:8px;display:grid;gap:12px;background:linear-gradient(100deg,var(--board-brand-soft),var(--board-card) 40%);border:1px solid var(--board-line);border-inline-start:3px solid var(--board-brand);border-radius:11px;padding:14px 16px;margin:14px 0;box-shadow:var(--board-shadow)}
.amoeba-v3 .focus-head,.amoeba-v3 .metric-crumbs,.amoeba-v3 .metric-links {display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.amoeba-v3 .focus-head {justify-content:space-between}
.amoeba-v3 .metric-crumbs {font-size:14px;gap:5px}
.amoeba-v3 .metric-crumbs button {color:var(--board-brand);padding:2px;border:0;background:transparent;cursor:pointer}
.amoeba-v3 .focus-action {display:inline-flex;align-items:center;gap:5px;color:var(--board-brand);background:var(--board-soft);border:1px solid var(--board-line);border-radius:5px;padding:5px 9px;cursor:pointer}
.amoeba-v3 .metric-links h3 {font-size:12px;color:var(--board-muted);min-width:6em}
.amoeba-v3 .metric-links button {display:inline-flex;align-items:center;gap:6px;padding:5px 9px;background:var(--board-card);color:var(--board-ink);border:1px solid var(--board-line);border-radius:999px;cursor:pointer}
.amoeba-v3 .metric-links button:hover {border-color:var(--board-brand);color:var(--board-brand)}
.amoeba-v3 .metric-links button b {font-variant-numeric:tabular-nums}
/* The topic cards carry their own pressed state; keep the outline for the rest. */
.amoeba-v3 .report-group button:not(.topic-card)[aria-pressed=true] {outline:2px solid var(--board-brand);outline-offset:-2px}
.amoeba-v3 .rank .rank-name {position:relative;display:grid;gap:4px}
.amoeba-v3 .rank .rank-name i {height:5px;border-radius:3px;background:var(--tone-blue);opacity:.9}
.amoeba-v3 .rank button {font:inherit;cursor:pointer;color:inherit}
.amoeba-v3 button:focus-visible {outline:2px solid var(--board-brand);outline-offset:2px}
.amoeba-v3 time,.amoeba-v3 .caption,.amoeba-v3 .empty {color:var(--board-muted)}
.amoeba-v3 .topic-menu-panel ul[role=menu] {box-sizing:border-box;min-width:min(208px,calc(100vw - 28px));max-width:min(320px,calc(100vw - 28px));max-height:min(360px,55dvh);overflow:auto;overscroll-behavior:contain;padding:5px;background:var(--board-card);border:1px solid var(--board-line);border-radius:13px;box-shadow:0 8px 25px rgba(34,23,15,.16)}
.amoeba-v3 .topic-menu-panel li[role=menuitemradio] {padding:8px 10px;color:var(--board-ink);line-height:1.45;border-radius:8px}
.amoeba-v3 .topic-menu-panel li[role=menuitemradio]:is(:hover,:focus-visible) {background:var(--board-soft);outline:1px solid var(--board-brand-line);outline-offset:-1px}
.amoeba-v3 .topic-menu-panel li[aria-checked=true] {background:linear-gradient(95deg,var(--board-brand-soft),var(--board-soft));color:var(--board-brand);font-weight:700}
.amoeba-v3 .topic-menu-label {display:flex;justify-content:space-between;align-items:center;gap:12px;min-width:0;white-space:normal;overflow-wrap:anywhere}
.amoeba-v3 .topic-menu-label svg {flex:none}
.amoeba-v3 .rank-grid {display:grid;gap:10px}
.amoeba-v3 .rank small {color:var(--board-muted)}
.amoeba-v3 .section-head {margin:20px 0 10px}
.amoeba-v3 .rank-grid {grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr));align-items:start}
.amoeba-v3 .rank,.amoeba-v3 .detail {border:1px solid var(--board-line);background:var(--board-card);border-radius:11px;overflow:hidden;box-shadow:var(--board-shadow)}
.amoeba-v3 .rank h3,.amoeba-v3 .detail {padding:14px}
.amoeba-v3 .rank h3 {border-bottom:1px solid var(--board-line);background:var(--board-soft);font-size:13px}
.amoeba-v3 .rank ol {list-style:none;padding:0 12px;margin:0;max-height:27rem;overflow:auto}
.amoeba-v3 .rank li + li {border-top:1px solid var(--board-line-2)}
.amoeba-v3 .rank button {display:grid;grid-template-columns:2ch minmax(0,1fr) auto 14px;align-items:center;gap:8px;width:100%;padding:9px 0;border:0;text-align:start;background:transparent}
.amoeba-v3 .rank button:hover {background:var(--board-soft);color:var(--board-brand)}
.amoeba-v3 .rank button span {overflow-wrap:anywhere}
.amoeba-v3 .rank button b {font-variant-numeric:tabular-nums;font-weight:650}
/* The leaders carry a touch more weight; the rest stay recessive. */
.amoeba-v3 .rank li:nth-child(-n+3) .rank-name {font-weight:600}
.amoeba-v3 .rank li:nth-child(-n+3) small {color:var(--board-brand);font-weight:700}
.amoeba-v3 .empty {padding:16px}
.amoeba-v3 .detail table {width:100%;border-collapse:collapse;margin-top:8px;font-variant-numeric:tabular-nums}
.amoeba-v3 .detail :is(th,td) {padding:8px 4px;border-bottom:1px solid var(--board-line-2);text-align:start}
.amoeba-v3 .detail thead th {font-size:12px;font-weight:600;color:var(--board-muted)}
.amoeba-v3 .detail p {margin-top:8px;color:var(--board-muted);font-size:12px}
.amoeba-v3 .section-head h2 {display:flex;align-items:center;gap:7px}
@media print {
  body:has(.amoeba-v3) :is(aside,button[aria-label="编辑看板"]) {display:none!important}
  body:has(.amoeba-v3) :is(html,main,section,div):has(.amoeba-v3),.amoeba-v3 .rank ol {height:auto!important;max-height:none!important;overflow:visible!important}
  .amoeba-v3 {display:block;height:auto}
  .amoeba-v3 .board-content {overflow:visible}
  .amoeba-v3 .rank li,.amoeba-v3 tr {break-inside:avoid}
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

function MetricReading({
  card,
  dim,
  locale,
}: {
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  locale: Locale;
}) {
  const value = card.dims[dim];
  if (value == null) return <>—</>;
  if (card.format === "money" && locale === "en")
    return <>{displayValue(value, card, locale)}</>;
  const formatted = formatMetricValue(value, card.format, "", locale);
  const scale = card.format === "money" ? formatted.match(/\s([万亿])$/) : null;
  const number = scale ? formatted.slice(0, -scale[0].length) : formatted;
  const unit =
    card.format === "money"
      ? (scale?.[1] ?? "") + "元"
      : card.format === "percent"
      ? ""
      : card.unit;
  return (
    <>
      {number}
      {unit && <small>{unit}</small>}
    </>
  );
}

function comparison(card: AmoebaMetricCard, dim: AmoebaDim) {
  const value = card.comparisons?.[dim];
  return (dim === "m" ? formatBudgetPct(value) : formatDelta(value)) || "—";
}

const topics = ["core", "oil", "nonoil", "energy", "finance", "pay"] as const;
type Topic = (typeof topics)[number];

interface V3TabConfig {
  template: string;
  heading?: string;
  metrics?: string[];
  blocks?: string[];
  chartStyle?: string;
  sections?: MetricSection[];
  schemaVersion?: 1;
  chapters?: TabContentChapter[];
  topNavChapterIds?: string[];
}

export interface V3BoardDesign {
  editingTab?: boolean;
  onPreviewRendered?: (versionId: string, revision: number) => void;
  onPreviewPending?: () => void;
  onPreviewError?: (versionId: string, revision: number) => void;
  onAccessRevoked?: () => void;
  frame?: {
    title?: string;
    accent?: string;
    density?: string;
    headerStyle?: string;
  };
  tabs: {
    id: string;
    name: string;
    icon?: string | null;
    enabled: boolean;
    versionId?: string | null;
    revision?: number;
    versionMode?: BindingQuery["mode"];
    config?: V3TabConfig | null;
  }[];
  tabId: string | null;
  onTabChange: (id: string) => void;
  staticId?: string | null;
  onStaticChange?: (id: string | null) => void;
  onMetricsChange?: (metrics: Record<string, AmoebaMetricCard>) => void;
}

const defaultOverviewBlocks = ["summary", "kpis", "sales", "gross", "trend"];
const defaultTopicBlocks = [
  "kpis",
  "gross",
  "trend",
  "details",
  "discounts",
  "ranks",
  "drilldown",
  "station",
];

function templateTopic(template: string | undefined): Topic | undefined {
  return topics.find((topic) => topic === template);
}

function hasBusinessReport(topic: string, config?: V3TabConfig) {
  if ((topic !== "oil" && topic !== "energy") || config?.metrics?.length)
    return false;
  if (config?.chapters?.length)
    return config.chapters.some((chapter) =>
      chapter.components.some(
        (item) => item.kind === "legacy" && item.legacyBlock === "details",
      ),
    );
  return (
    !config?.sections?.length &&
    (config?.blocks ?? defaultTopicBlocks).includes("details")
  );
}

function topNavChapters(config: V3TabConfig | null | undefined) {
  return (config?.topNavChapterIds ?? []).flatMap((id) => {
    const chapter = config?.chapters?.find((entry) => entry.id === id);
    return chapter ? [chapter] : [];
  });
}

function isEmptyCustomTab(config: V3TabConfig | undefined) {
  return (
    config?.template === "custom" &&
    !config.chapters?.length &&
    !config.sections?.length &&
    !config.metrics?.length &&
    !config.blocks?.length &&
    !config.heading
  );
}

function renderBlocks(blocks: string[], content: Record<string, ReactNode>) {
  return [...new Set(blocks)].map((block) =>
    content[block] ? (
      <div key={block} data-board-block={block}>
        {content[block]}
      </div>
    ) : null,
  );
}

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
const overviewGroups = [
  {
    tone: "blue",
    metrics: [
      ["oil", "oil"],
      ["ng", "energy"],
    ],
  },
  {
    tone: "teal",
    metrics: [
      ["kwh", "energy"],
      ["rev", "nonoil"],
    ],
  },
  {
    tone: "orange",
    metrics: [
      ["profit", "finance"],
      ["dis", "finance"],
    ],
  },
] as const;
const isOffer = (key: string) => /^dis[1-9]$/.test(key);

function topicGroups(topic: Topic, data?: AmoebaOverview | null) {
  if (!data || topic === "core") return [];
  // The MCP catalog has no preset grouping. Match this template to returned cards.
  if (!data.groups.length) {
    const keys =
      topic === "finance"
        ? [...topicLeadMetrics.finance, ...grossSeries.map(([key]) => key)]
        : topic === "pay"
        ? topicLeadMetrics.pay
        : businessMetrics[topic];
    const available = keys.filter((key) => data.metrics[key]);
    return available.length
      ? [{ category: topic, metric_keys: available }]
      : [];
  }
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

function configuredTopicGroups(metrics: string[], data: AmoebaOverview) {
  const byCategory = new Map<string, string[]>();
  for (const key of new Set(metrics)) {
    const card = data.metrics[key];
    if (!card) continue;
    const category =
      data.groups.find((group) => group.metric_keys.includes(key))?.category ??
      card.category;
    const keys = byCategory.get(category);
    if (keys) keys.push(key);
    else byCategory.set(category, [key]);
  }
  return Array.from(byCategory, ([category, metric_keys]) => ({
    category,
    metric_keys,
  }));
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
  label,
}: {
  card: AmoebaMetricCard;
  asof: string | null;
  label?: string;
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
  if (!points.some(({ value }) => value !== null)) return null;
  const plot = (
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
  return label ? (
    <div className="kpi-history">
      <small>{label}</small>
      {plot}
    </div>
  ) : (
    plot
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
  canDrill,
  config,
  rangeStart,
}: {
  data: AmoebaOverview;
  locale: Locale;
  onMetric: (topic: Topic, key: string) => void;
  canDrill: (topic: Topic) => boolean;
  config?: V3TabConfig;
  rangeStart?: string;
}) {
  const t = labels[locale];
  const start = rangeStart;
  const { asof, dim } = data;
  const baselineGroups = overviewGroups
    .map(({ tone, metrics }) => ({
      tone,
      entries: metrics.flatMap(([key, topic]) => {
        const card = data.metrics[key];
        return card ? [{ card, topic }] : [];
      }),
    }))
    .filter(({ entries }) => entries.length > 0);
  const groups = config?.metrics?.length
    ? config.metrics.flatMap((key) => {
        const card = data.metrics[key];
        if (!card) return [];
        const entry = baselineGroups
          .flatMap(({ entries }) => entries)
          .find(({ card }) => card.metric_key === key);
        return [
          {
            tone: toneOf(key) ?? "blue",
            entries: [{ card, topic: entry?.topic }],
          },
        ];
      })
    : baselineGroups;
  const cards = groups.flatMap(({ entries }) =>
    entries.map(({ card }) => card),
  );
  const summary = (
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
  );
  const kpis = (
    <section className="overview-kpis" aria-label={t.coreMetrics}>
      <h2>
        <Gauge size={15} aria-hidden />
        {t.coreMetrics}
      </h2>
      {cards.length ? (
        <div className="kpi-spread">
          {groups.map(({ tone, entries }) => {
            const primary = entries[0].card;
            const contextDim = dim === "m" ? "y" : "m";
            const cumulative = primary.dims[contextDim];
            const budget = primary.comparisons?.m;
            return (
              <div
                className="metric-pair"
                key={primary.metric_key}
                style={toneStyle(tone)}
                role="group"
                aria-label={entries
                  .map(({ card }) => metricName(card, locale))
                  .join(" / ")}
              >
                <div className="pair-values">
                  {entries.map(({ card, topic }, index) => (
                    <OverviewMetric
                      key={card.metric_key}
                      card={card}
                      dim={dim}
                      locale={locale}
                      featured={index === 0}
                      onClick={
                        topic && canDrill(topic)
                          ? () => onMetric(topic, card.metric_key)
                          : undefined
                      }
                    />
                  ))}
                </div>
                {(cumulative != null || (dim !== "m" && budget != null)) && (
                  <div className="kpi-context">
                    <strong>{metricName(primary, locale)}</strong>
                    {cumulative != null && (
                      <span>
                        {contextDim === "m"
                          ? locale === "zh"
                            ? "本月累计"
                            : "Month to date"
                          : locale === "zh"
                          ? "本年累计"
                          : "Year to date"}
                        <b>{displayValue(cumulative, primary, locale)}</b>
                      </span>
                    )}
                    {dim !== "m" && budget != null && (
                      <span>
                        {locale === "zh" ? "月预算达成" : "Monthly attainment"}
                        <b>{formatBudgetPct(budget)}</b>
                      </span>
                    )}
                  </div>
                )}
                <KpiSpark
                  card={primary}
                  asof={asof}
                  label={metricName(primary, locale) + " · " + t.trend}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <p className="empty">{t.noMetrics}</p>
      )}
    </section>
  );
  return (
    <OverviewCharts
      rangeStart={rangeStart}
      data={data}
      locale={locale}
      cards={cards}
      config={config}
      summary={summary}
      kpis={kpis}
    />
  );
}

function OverviewMetric({
  card,
  dim,
  locale,
  featured,
  onClick,
}: {
  card: AmoebaMetricCard;
  dim: AmoebaDim;
  locale: Locale;
  featured: boolean;
  onClick?: () => void;
}) {
  const Element = onClick ? "button" : "div";
  return (
    <Element
      type={onClick ? "button" : undefined}
      className={featured ? "overview-kpi featured" : "overview-kpi compact"}
      onClick={onClick}
    >
      <span className="overview-kpi-name">
        {featured && <MetricIcon card={card} size={17} />}
        <span className="kpi-label">{metricName(card, locale)}</span>
        {isDemoCard(card) && <DemoTag locale={locale} />}
      </span>
      <strong className="overview-kpi-value">
        <MetricReading card={card} dim={dim} locale={locale} />
      </strong>
      <ChangePill
        card={card}
        dim={dim}
        locale={locale}
        neutral={card.metric_key === "dis"}
      />
    </Element>
  );
}

const salesSeries = [
  ["gas", "汽油销量", "Gasoline sales", "blue"],
  ["die", "柴油销量", "Diesel sales", "teal"],
  ["lng", "LNG销量", "LNG sales", "gold"],
  ["cng", "CNG销量", "CNG sales", "violet"],
] as const;

const grossSeries = [
  ["gasgp", "油品毛利", "Fuel gross profit"],
  ["nonoilgp", "非油毛利", "Non-fuel gross profit"],
  ["nggp", "天然气毛利", "Natural gas gross profit"],
  ["chggp", "充电毛利", "Charging gross profit"],
] as const;

/** The overview compares daily bars; a topic follows one metric as a line. */
function TrendPanel({
  cards,
  locale,
  asof,
  start,
  detailTitle,
  bars = !detailTitle,
}: {
  cards: AmoebaMetricCard[];
  locale: Locale;
  asof: string | null;
  start?: string;
  detailTitle?: string;
  bars?: boolean;
}) {
  const zh = locale === "zh";
  const headingId = useId();
  const gradientId = useId().replace(/:/g, "");
  const [metricKey, setMetricKey] = useState("");
  const plottable = cards.filter((card) =>
    card.spark.some(({ value }) => value !== null),
  );
  const active =
    cards.find((card) => card.metric_key === metricKey) ??
    plottable[0] ??
    cards[0];
  const history = datedSpark(active?.spark ?? []);
  const lastDay = asof ? Date.parse(asof) : history.at(-1)?.day;
  const firstDay = start
    ? Date.parse(start)
    : lastDay != null
    ? lastDay - 6 * dayMs
    : undefined;
  const points = history.filter(
    ({ day }) =>
      (firstDay == null || day >= firstDay) &&
      (lastDay == null || day <= lastDay),
  );
  const observed = points.filter(({ value }) => value !== null);
  const ticks =
    firstDay != null &&
    lastDay != null &&
    lastDay >= firstDay &&
    lastDay - firstDay <= 6 * dayMs
      ? Array.from(
          { length: Math.floor((lastDay - firstDay) / dayMs) + 1 },
          (_, i) => firstDay + i * dayMs,
        )
      : undefined;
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
      className={
        detailTitle
          ? "overview-chart-panel detail-trend-panel"
          : "overview-chart-panel overview-trend-panel"
      }
      aria-labelledby={detailTitle ? undefined : headingId}
      aria-label={
        detailTitle
          ? zh
            ? "当前指标走势"
            : "Selected metric trend"
          : undefined
      }
      style={toneStyle(
        detailTitle && active ? toneOf(active.metric_key) : "blue",
      )}
    >
      <div className="trend-head">
        <h2 id={headingId}>
          <ChartLine size={15} aria-hidden />
          {detailTitle ?? (zh ? "近期经营走势" : "Recent Operating Trends")}
        </h2>
        {!detailTitle && cards.length > 0 && (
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
              <span
                className="trend-legend"
                title={
                  zh ? "仅纳入有数据的日期" : "Days with observations only"
                }
              >
                {zh ? "日均值" : "Daily mean"} ·{" "}
                {displayValue(mean, active, locale)}
              </span>
            )}
          </div>
          <div className="trend-plot">
            <ResponsiveContainer width="100%" height="100%" minWidth={1}>
              <ComposedChart
                accessibilityLayer
                data={series}
                margin={{ top: 10, right: 12, bottom: 0, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke="var(--board-line-2)" />
                <XAxis
                  dataKey="day"
                  type="number"
                  scale="time"
                  domain={["dataMin", "dataMax"]}
                  padding={{ left: 13, right: 13 }}
                  ticks={ticks}
                  tickFormatter={(day: number) => formatDay(day).slice(5)}
                  tick={{ fill: "var(--board-muted)", fontSize: 10 }}
                  axisLine={{ stroke: "var(--board-line)" }}
                  tickLine={false}
                  minTickGap={22}
                />
                <YAxis
                  width={43}
                  tickFormatter={(value: number) => compact.format(value)}
                  tick={{ fill: "var(--board-muted)", fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine y={0} stroke="var(--board-line)" />
                {mean != null && (
                  <ReferenceLine
                    y={mean}
                    stroke="var(--board-ink-2)"
                    strokeDasharray="4 3"
                    strokeWidth={1.5}
                    zIndex={500}
                  />
                )}
                <Tooltip
                  cursor={{ fill: "var(--board-soft)", fillOpacity: 0.6 }}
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
                {!bars ? (
                  <>
                    <defs>
                      <linearGradient
                        id={gradientId}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="var(--tone)"
                          stopOpacity={0.19}
                        />
                        <stop
                          offset="100%"
                          stopColor="var(--tone)"
                          stopOpacity={0.02}
                        />
                      </linearGradient>
                    </defs>
                    <Area
                      dataKey="value"
                      name={metricName(active, locale)}
                      type="linear"
                      connectNulls={false}
                      stroke="var(--tone)"
                      strokeWidth={2.5}
                      fill={`url(#${gradientId})`}
                      dot={{
                        r: observed.length <= 14 ? 3 : 1.5,
                        fill: "var(--board-card)",
                        strokeWidth: observed.length <= 14 ? 2 : 1,
                      }}
                      activeDot={{ r: 4 }}
                      isAnimationActive={false}
                    />
                  </>
                ) : (
                  <Bar
                    dataKey="value"
                    name={metricName(active, locale)}
                    fill="var(--tone)"
                    fillOpacity={0.76}
                    maxBarSize={21}
                    minPointSize={(value) => (value === 0 ? 2 : 0)}
                    radius={2}
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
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

function GrossProfitPanel({
  data,
  locale,
  title,
}: {
  data: AmoebaOverview;
  locale: Locale;
  title?: string;
}) {
  const chartId = useId();
  const zh = locale === "zh";
  const currentValue = (card?: AmoebaMetricCard) =>
    card?.dims[data.dim] ?? null;
  const gross = grossSeries.map(([key, nameZh, nameEn]) => {
    const card = data.metrics[key];
    return {
      key,
      label: card ? metricName(card, locale) : zh ? nameZh : nameEn,
      value: currentValue(card),
      card,
    };
  });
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
  const totalCard = grossReported[0]?.card;

  return (
    <section
      className="overview-chart-panel overview-gross-panel"
      aria-labelledby={chartId}
    >
      <h2>
        <Coins size={15} aria-hidden />
        <span id={chartId}>
          {title ?? (zh ? "效益类" : "Gross Profit by Category")}
        </span>
        {grossDemo && <DemoTag locale={locale} />}
      </h2>
      <dl className="gross-rows">
        {gross.map(({ key, label, value, card }) => {
          const loss = value !== null && value < 0;
          const span = value === null ? 0 : (Math.abs(value) / grossSpan) * 100;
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
                <u style={{ left: `clamp(0px,${zero}%,calc(100% - 1px))` }} />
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
  );
}

function OverviewCharts({
  data,
  rangeStart,
  locale,
  cards,
  config,
  summary,
  kpis,
}: {
  data: AmoebaOverview;
  rangeStart?: string;
  locale: Locale;
  cards: AmoebaMetricCard[];
  config?: V3TabConfig;
  summary: ReactNode;
  kpis: ReactNode;
}) {
  const chartId = useId();
  const start = rangeStart;
  const zh = locale === "zh";
  const currentValue = (card?: AmoebaMetricCard) =>
    card?.dims[data.dim] ?? null;
  const sales = salesSeries.map(([key, nameZh, nameEn, tone]) => {
    const card = data.metrics[key];
    return {
      key,
      label: card ? metricName(card, locale) : zh ? nameZh : nameEn,
      value: currentValue(card),
      card,
      tone,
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
  let angle = 0;
  const ring = showShares
    ? sales.flatMap(({ tone, value }) => {
        if (!value) return [];
        const startAngle = angle;
        angle += (value / salesTotal) * 360;
        return [`var(--tone-${tone}) ${startAngle}deg ${angle}deg`];
      })
    : [];
  const kwh = data.metrics.kwh;
  const perGun = data.metrics.chgpergun;
  const charging = currentValue(kwh) === null ? perGun ?? kwh : kwh;
  const volumeLabel =
    hasNegativeSales || sales.every(({ value }) => value === null)
      ? "—"
      : new Intl.NumberFormat(locale, {
          maximumFractionDigits: 2,
          notation: salesTotal >= 10000 ? "compact" : "standard",
        }).format(salesTotal);

  const salesMix = (
    <section
      className="overview-chart-panel"
      aria-labelledby={`${chartId}-sales`}
    >
      <h2>
        <Layers size={15} aria-hidden />
        <span id={`${chartId}-sales`}>
          {zh ? "分类销量与新能源" : "Sales Mix and New Energy"}
        </span>
        {salesDemo && <DemoTag locale={locale} />}
      </h2>
      <div className="mix-body">
        <div
          className="mix-total"
          style={
            ring.length
              ? { background: `conic-gradient(${ring.join(",")})` }
              : undefined
          }
          role={showShares ? "img" : undefined}
          aria-label={
            showShares
              ? [
                  `${
                    salesDemo ? labels[locale].demo + " · " : ""
                  }${volumeLabel} ${zh ? "吨" : "t"}`,
                  ...sales.map(
                    ({ label, value }) =>
                      `${label} ${((value! / salesTotal) * 100).toFixed(1)}%`,
                  ),
                ].join("，")
              : undefined
          }
        >
          <div>
            <b>
              {volumeLabel} <small>{zh ? "吨" : "t"}</small>
            </b>
            <small>
              {salesDemo
                ? labels[locale].demo
                : missingSales
                ? zh
                  ? "已报销量"
                  : "Reported sales"
                : zh
                ? "油气销量"
                : "Fuel & gas"}
            </small>
          </div>
        </div>
        <dl className="mix-legend">
          {sales.map(({ key, label, value, card, tone }) => (
            <div key={key} style={toneStyle(tone)}>
              <dt>
                <i aria-hidden="true" />
                {label}
              </dt>
              <dd>
                {card ? displayValue(value, card, locale) : "—"}
                {showShares && value != null && (
                  <small>{((value / salesTotal) * 100).toFixed(1)}%</small>
                )}
                {card && isDemoCard(card) && (
                  <>
                    {" "}
                    <DemoTag locale={locale} />
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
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
  );
  const gross = <GrossProfitPanel data={data} locale={locale} />;
  const trend = (
    <TrendPanel
      cards={cards}
      locale={locale}
      asof={data.asof}
      start={data.dim === "range" ? start : undefined}
    />
  );
  const blocks = config?.blocks ?? defaultOverviewBlocks;
  return (
    <div className="overview">
      {blocks.join(",") === defaultOverviewBlocks.join(",") ? (
        <>
          {summary}
          {kpis}
          <div className="overview-charts">
            {salesMix}
            {gross}
            {trend}
          </div>
        </>
      ) : (
        renderBlocks(blocks, { summary, kpis, sales: salesMix, gross, trend })
      )}
    </div>
  );
}

const topicLeadMetrics = {
  oil: ["oil", "gas", "die"],
  nonoil: ["rev", "nonoilgp", "gprate"],
  energy: ["ng", "kwh"],
  finance: ["profit", "dis"],
  pay: ["pay"],
};

function TopicMetricGroup({
  overview,
  category,
  keys,
  locale,
  selectedKey,
  headline,
  budget,
  compact,
  title: sectionTitle,
  onOpen,
}: {
  overview: AmoebaOverview;
  category: string;
  keys: string[];
  locale: Locale;
  selectedKey?: string;
  headline?: boolean;
  budget?: boolean;
  compact?: boolean;
  title?: string;
  onOpen: (key: string) => void;
}) {
  const t = labels[locale];
  const zh = locale === "zh";
  const title = sectionTitle ?? t.sections[category] ?? category;
  const { dim } = overview;
  const cards = keys.map((key) => overview.metrics[key]).filter(Boolean);
  if (!cards.length) return null;
  return (
    <section
      className={headline ? "topic-section topic-headline" : "topic-section"}
      aria-label={title}
    >
      {(!headline || sectionTitle) && (
        <div className="topic-section-head">
          <h2>
            <SectionIcon category={category} size={15} />
            {title}
          </h2>
        </div>
      )}
      {headline ? (
        <div className="topic-grid" data-count={Math.min(cards.length, 4)}>
          {cards.map((card) => {
            const note = locale === "zh" ? card.note_zh : card.note_en;
            const attainment = budget ? card.comparisons?.m : null;
            const discount = card.metric_key === "dis";
            const tone =
              card.metric_key === "rev"
                ? "rose"
                : card.metric_key === "nonoilgp"
                ? "orange"
                : card.metric_key === "gprate"
                ? "teal"
                : toneOf(card.metric_key);
            const hero = budget || compact;
            return (
              <button
                type="button"
                key={card.metric_key}
                className={
                  discount ? "topic-card topic-card-discount" : "topic-card"
                }
                style={toneStyle(tone)}
                aria-pressed={
                  selectedKey === undefined
                    ? undefined
                    : selectedKey === card.metric_key
                }
                onClick={() => onOpen(card.metric_key)}
              >
                {hero && (
                  <span className="topic-hero-icon">
                    <MetricIcon card={card} size={22} />
                  </span>
                )}
                <span className="topic-card-name">
                  {!hero && <MetricIcon card={card} size={15} />}
                  <span className="topic-label">
                    {metricName(card, locale)}
                  </span>
                  {isDemoCard(card) && <DemoTag locale={locale} />}
                  <ChevronRight size={13} aria-hidden />
                </span>
                <strong className="topic-card-value">
                  <MetricReading card={card} dim={dim} locale={locale} />
                </strong>
                <span className="topic-card-foot">
                  {(dim !== "m" || attainment == null) && (
                    <ChangePill
                      card={card}
                      dim={dim}
                      locale={locale}
                      neutral={discount || card.category === "discount"}
                    />
                  )}
                  {note && <span className="topic-card-note">{note}</span>}
                </span>
                {attainment != null && (
                  <span className="topic-card-budget">
                    {zh ? "月预算达成" : "Monthly budget attainment"}
                    <b>{formatBudgetPct(attainment)}</b>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="topic-ledger-wrap">
          <table
            className={
              compact ? "topic-ledger topic-ledger-compact" : "topic-ledger"
            }
            aria-label={title}
          >
            <thead>
              <tr>
                <th scope="col">{zh ? "指标" : "Metric"}</th>
                <th scope="col" className="topic-ledger-value">
                  {zh ? "当期实绩" : "Actual"}
                </th>
                <th scope="col">{zh ? "单位" : "Unit"}</th>
                <th scope="col">{t.change[dim]}</th>
                {!compact && (
                  <th scope="col" className="topic-ledger-trend">
                    {zh ? "近七日" : "Last 7 days"}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {cards.map((card) => {
                const value = card.dims[dim];
                const note = zh ? card.note_zh : card.note_en;
                return (
                  <tr
                    key={card.metric_key}
                    style={toneStyle(toneOf(card.metric_key))}
                  >
                    <th scope="row">
                      <button
                        type="button"
                        title={note || undefined}
                        aria-pressed={selectedKey === card.metric_key}
                        onClick={() => onOpen(card.metric_key)}
                      >
                        <MetricIcon card={card} size={14} />
                        {metricName(card, locale)}
                        {isDemoCard(card) && <DemoTag locale={locale} />}
                        <ChevronRight size={12} aria-hidden />
                      </button>
                    </th>
                    <td className="topic-ledger-value">
                      {card.format === "percent" && value != null
                        ? value.toFixed(1)
                        : !zh && card.format === "money" && value != null
                        ? new Intl.NumberFormat("en", {
                            notation: "compact",
                            maximumFractionDigits: 2,
                          }).format(value)
                        : formatMetricValue(value, card.format, "", locale)}
                    </td>
                    <td>
                      {card.format === "money"
                        ? zh
                          ? "元"
                          : "CNY"
                        : card.format === "percent"
                        ? "%"
                        : card.unit || "—"}
                    </td>
                    <td>
                      {card.comparisons?.[dim] == null
                        ? "—"
                        : comparison(card, dim)}
                    </td>
                    {!compact && (
                      <td className="topic-ledger-trend">
                        {card.spark.some(({ value }) => value !== null) ? (
                          <KpiSpark card={card} asof={overview.asof} />
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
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
  chartStyle,
}: {
  overview: AmoebaOverview;
  keys: string[];
  locale: Locale;
  selectedKey?: string;
  onOpen: (key: string) => void;
  chartStyle?: string;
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
                    {chartStyle !== "table" && (
                      <span aria-hidden>
                        <i
                          style={{
                            width: `${Math.min(100, Math.max(0, pct))}%`,
                          }}
                        />
                      </span>
                    )}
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
  result,
  period,
  locale,
  units,
  onSelect,
}: {
  result: ReturnType<typeof useEmployeeRanking>;
  period: string;
  locale: Locale;
  units: AmoebaBusinessUnit[];
  onSelect: (id: number) => void;
}) {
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

function BoundSections({
  sections,
  data,
  locale,
  rangeStart,
  onOpen,
}: {
  sections: MetricSection[];
  data: AmoebaOverview;
  locale: Locale;
  rangeStart?: string;
  onOpen: (key: string) => void;
}) {
  return (
    <div className="bound-sections">
      {sections.map(({ title, kind, width, metrics }, index) => {
        const missing = metrics.filter((key) => !data.metrics[key]);
        const first = data.metrics[metrics[0]];
        return (
          <div className="bound-section" key={index} data-width={width}>
            {kind === "trend" || kind === "bars" ? (
              <TrendPanel
                cards={first ? [first] : []}
                detailTitle={title}
                bars={kind === "bars"}
                locale={locale}
                asof={data.asof}
                start={rangeStart}
              />
            ) : (
              <div className="topic-workspace-panel">
                {missing.length === metrics.length && <h2>{title}</h2>}
                <TopicMetricGroup
                  overview={data}
                  keys={metrics}
                  category={first?.category ?? "core"}
                  headline={kind === "kpis"}
                  title={title}
                  locale={locale}
                  onOpen={onOpen}
                />
              </div>
            )}
            {missing.length > 0 && (
              <p className="caption">
                {locale === "zh" ? "指标不可用：" : "Unavailable metrics: "}
                {missing.join(", ")}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

export type BoardFrameAction =
  | { type: "metric" | "detail"; key: string }
  | { type: "navigateMetric"; topic: string; key: string }
  | { type: "trail"; keys: string[] }
  | { type: "unit"; id: number }
  | { type: "retryEmployee" }
  | { type: "chapter"; id: string }
  | {
      type: "filter";
      dimension: ContentFilter;
      id: string;
      value: string | number | null;
    };

type BindingData = BindingResult | "loading" | "unavailable";
function isBoardAccessError(error: unknown) {
  return error instanceof ApiResponseError
    ? error.status === 401 || error.status === 403
    : error instanceof Error && error.message === "Unauthorized";
}
type ActiveFilters = Partial<
  Record<ContentFilter, Record<string, string | number>>
>;

export interface BoardFrameSnapshot {
  tabName?: string;
  tabIcon?: string;
  versionId: string;
  revision: number;
  tabId: string;
  activeChapterId?: string;
  locale: Locale;
  dark?: boolean;
  config?: V3TabConfig;
  accent?: string;
  density?: string;
  dim: AmoebaDim;
  asof: string;
  requestedAsOf?: string;
  resolution?: "requested" | "latestReported";
  start?: string;
  timeZone?: string;
  mode?: BindingQuery["mode"];
  scope?: { departmentId: number | null; level?: Level };
  rangeStart?: string;
  data: AmoebaOverview | null;
  raw: AmoebaOverview | null;
  topic: Topic | "custom";
  metricPath: string[];
  current?: AmoebaBusinessUnit;
  crumbs: { name: string }[];
  descendants: AmoebaBusinessUnit[];
  units: AmoebaBusinessUnit[];
  drillTopics: Topic[];
  employee: Omit<ReturnType<typeof useEmployeeRanking>, "reload">;
  bindings: Record<string, BindingData>;
  filters: ActiveFilters;
}

interface BoardFrameContentProps {
  snapshot: BoardFrameSnapshot;
  onAction: (action: BoardFrameAction) => void;
  onComponentError?: (nodeId: string) => void;
  onComponentRecovered?: (nodeId: string) => void;
  embedded?: boolean;
}

interface ContentBoundaryProps {
  nodeId: string;
  resetKey: string;
  locale: Locale;
  children: ReactNode;
  onError?: (nodeId: string) => void;
  onRecovered?: (nodeId: string) => void;
}

class ContentNodeBoundary extends Component<
  ContentBoundaryProps,
  { failed: boolean; resetKey: string; attempt: number }
> {
  state = { failed: false, resetKey: this.props.resetKey, attempt: 0 };

  static getDerivedStateFromProps(
    props: ContentBoundaryProps,
    state: { resetKey: string },
  ) {
    return props.resetKey === state.resetKey
      ? null
      : { failed: false, resetKey: props.resetKey, attempt: 0 };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError?.(this.props.nodeId);
  }

  componentDidUpdate(
    _previousProps: ContentBoundaryProps,
    previous: { failed: boolean },
  ) {
    if (previous.failed && !this.state.failed) {
      this.props.onRecovered?.(this.props.nodeId);
    }
  }

  render() {
    const { children, locale, nodeId } = this.props;
    if (!this.state.failed)
      return <div key={this.state.attempt}>{children}</div>;
    const zh = locale === "zh";
    return (
      <div role="alert" className="caption">
        <p>{zh ? "此区块无法显示。" : "This section could not render."}</p>
        <p>
          {zh ? "区块标识" : "Section ID"} <code>{nodeId}</code>
        </p>
        <button
          type="button"
          onClick={() =>
            this.setState(({ attempt }) => ({
              failed: false,
              attempt: attempt + 1,
            }))
          }
        >
          {zh ? "重试此区块" : "Retry this section"}
        </button>
      </div>
    );
  }
}

function BoundRows({
  component,
  snapshot,
  onAction,
}: BoardFrameContentProps & {
  component: TabContentComponent;
}) {
  const { locale, bindings, filters } = snapshot;
  const zh = locale === "zh";
  const binding = component.binding!;
  const result = bindings[binding.id];
  const [sort, setSort] = useState<{ key: string; descending: boolean }>();
  const [calendarMonth, setCalendarMonth] = useState<string>();
  if (!result || result === "loading") return <PumpjackLoader />;
  if (result === "unavailable" || result.status === "unavailable") {
    const reasons: Record<string, [string, string]> = {
      query_budget_exceeded: [
        "查询范围较大，请缩短期间或选择更小的机构。",
        "Shorten the period or select a smaller organization.",
      ],
      no_visible_child_organizations: [
        "当前范围没有可用于分组的下级机构。",
        "There are no visible child organizations to group.",
      ],
      metric_not_in_catalog: [
        "此指标已从 MCP 目录移除，请在草稿中核对绑定。",
        "This metric is absent from the MCP catalog. Review the draft binding.",
      ],
      metric_aggregation_unsupported: [
        "数据源未提供受支持的汇总口径。",
        "The source does not provide a supported aggregation.",
      ],
      source_timeout: [
        "读取 MCP 超时，可使用看板刷新重试。",
        "The MCP request timed out. Refresh the dashboard to retry.",
      ],
    };
    const reason =
      result !== "unavailable" && result.reason
        ? reasons[result.reason]
        : undefined;
    return (
      <p role="status">
        {reason
          ? reason[zh ? 0 : 1]
          : zh
          ? "该区块的 MCP 数据不可用。"
          : "MCP data is unavailable for this section."}
      </p>
    );
  }
  if (!result.rows.length && component.kind !== "calendar")
    return (
      <p role="status">
        {zh
          ? "此时间和机构范围暂无记录。"
          : "No records for this period and organization."}
      </p>
    );
  const keys = component.metrics ?? [];
  const dimension = binding.dimension;
  const emitId = component.emit?.[dimension];
  const selected = emitId ? filters[dimension]?.[emitId] : undefined;
  const label = (key: string) => result.metrics[key]?.name ?? key;
  const renderedValue = (value: number | undefined, key: string) =>
    formatMetricValue(value, "number", result.metrics[key]?.unit ?? "", locale);
  const identity = (row: BindingResult["rows"][number]) =>
    dimension === "date" ? row.date : row.department_id;
  const select = (value: string | number) => {
    if (emitId)
      onAction({
        type: "filter",
        dimension,
        id: emitId,
        value: selected === value ? null : value,
      });
    else if (typeof value === "number") onAction({ type: "unit", id: value });
  };
  const rows = [...result.rows];
  const sorting =
    sort ??
    (component.kind === "ranking"
      ? { key: keys[0], descending: true }
      : undefined);
  if (sorting?.key)
    rows.sort((a, b) => {
      const left = a.values[sorting.key],
        right = b.values[sorting.key];
      if (left == null) return right == null ? 0 : 1;
      if (right == null) return -1;
      return (left - right) * (sorting.descending ? -1 : 1);
    });
  const missing = keys.filter((key) => !result.metrics[key]);
  const status =
    result.status === "partial" || missing.length > 0 ? (
      <p role="status" className="caption">
        {zh ? "阿米巴 MCP 部分数据缺失" : "Some MCP data is unavailable"}
        {result.expected_sites > 0 && (
          <>
            {" "}
            · {zh ? "已报站点" : "Reporting sites"} {result.reporting_sites}/
            {result.expected_sites}
          </>
        )}
        {missing.length ? " · " + missing.join(", ") : ""}
      </p>
    ) : null;
  if (component.kind === "calendar" && dimension === "date") {
    const monthly = new Map(rows.map((row) => [row.date, row]));
    const firstMonth = result.date_from.slice(0, 7);
    const lastMonth = result.date_to.slice(0, 7);
    const month =
      calendarMonth && firstMonth <= calendarMonth && calendarMonth <= lastMonth
        ? calendarMonth
        : lastMonth;
    const time = new Date(month + "-01T00:00:00Z");
    const moveMonth = (offset: number) => {
      const next = new Date(time);
      next.setUTCMonth(next.getUTCMonth() + offset);
      setCalendarMonth(next.toISOString().slice(0, 7));
    };
    const days: string[] = [];
    for (
      const date = new Date(time);
      date.getUTCMonth() === time.getUTCMonth();
      date.setUTCDate(date.getUTCDate() + 1)
    )
      days.push(date.toISOString().slice(0, 10));
    const weekStart = (time.getUTCDay() + 6) % 7;
    const labels = zh
      ? ["一", "二", "三", "四", "五", "六", "日"]
      : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    return (
      <>
        <div className="binding-calendar-header">
          <button
            type="button"
            aria-label={zh ? "上月" : "Previous month"}
            disabled={month <= firstMonth}
            onClick={() => moveMonth(-1)}
          >
            <ChevronLeft size={14} aria-hidden />
          </button>
          <time dateTime={month}>{month}</time>
          <button
            type="button"
            aria-label={zh ? "下月" : "Next month"}
            disabled={month >= lastMonth}
            onClick={() => moveMonth(1)}
          >
            <ChevronRight size={14} aria-hidden />
          </button>
        </div>
        <div className="binding-calendar">
          {labels.map((day) => (
            <strong key={day}>{day}</strong>
          ))}
          {Array.from({ length: weekStart }, (_, index) => (
            <span key={"space-" + index} />
          ))}
          {days.map((day) => (
            <button
              key={day}
              type="button"
              aria-pressed={selected === day}
              disabled={
                !emitId || day < result.date_from || day > result.date_to
              }
              onClick={() => select(day)}
            >
              <time dateTime={day}>{day}</time>
              <b>{renderedValue(monthly.get(day)?.values[keys[0]], keys[0])}</b>
            </button>
          ))}
        </div>
        {status}
      </>
    );
  }
  if (
    ["trend", "bars", "comparison"].includes(component.kind) &&
    dimension === "date"
  ) {
    const cards = keys.flatMap((key) => {
      const meta = result.metrics[key];
      if (!meta) return [];
      return [
        {
          metric_key: key,
          name_zh: meta.name,
          name_en: meta.name,
          unit: meta.unit,
          format: "number",
          category: "",
          color: "",
          sort: 0,
          formula: "",
          note_en: meta.definition,
          note_zh: meta.definition,
          dims: { d: null, m: null, y: null },
          delta_pct: null,
          delta_kind: null,
          budget_value: null,
          budget_pct: null,
          spark: rows.flatMap((row) =>
            row.date
              ? [{ date: row.date, value: row.values[key] ?? null }]
              : [],
          ),
        } satisfies AmoebaMetricCard,
      ];
    });
    return (
      <>
        <TrendPanel
          cards={cards}
          detailTitle={component.title}
          bars={component.kind === "bars"}
          locale={locale}
          asof={result.date_to}
          start={result.date_from}
        />
        {emitId && (
          <label>
            {zh ? "联动日期" : "Linked date"}{" "}
            <select
              value={typeof selected === "string" ? selected : ""}
              onChange={(event) =>
                onAction({
                  type: "filter",
                  dimension: "date",
                  id: emitId,
                  value: event.target.value || null,
                })
              }
            >
              <option value="">{zh ? "全部日期" : "All dates"}</option>
              {rows.flatMap(({ date }) =>
                date ? (
                  <option key={date} value={date}>
                    {date}
                  </option>
                ) : (
                  []
                ),
              )}
            </select>
          </label>
        )}
        {status}
      </>
    );
  }
  return (
    <>
      <div className="binding-table">
        <table aria-label={component.title}>
          <thead>
            <tr>
              <th scope="col">
                {dimension === "date"
                  ? zh
                    ? "日期"
                    : "Date"
                  : zh
                  ? "机构"
                  : "Organization"}
              </th>
              {keys.map((key) => (
                <th
                  scope="col"
                  key={key}
                  aria-sort={
                    sorting?.key === key
                      ? sorting.descending
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSort({
                        key,
                        descending: sorting?.key !== key || !sorting.descending,
                      })
                    }
                  >
                    {label(key)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = identity(row);
              if (id == null) return null;
              return (
                <tr key={id}>
                  <th scope="row">
                    {emitId || dimension !== "date" ? (
                      <button
                        type="button"
                        aria-pressed={emitId ? selected === id : undefined}
                        onClick={() => select(id)}
                      >
                        {row.name ?? id}
                      </button>
                    ) : (
                      row.name ?? id
                    )}
                  </th>
                  {keys.map((key) => (
                    <td key={key}>{renderedValue(row.values[key], key)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {status}
    </>
  );
}

function ReportChapter({
  sectionId,
  snapshot,
  onAction,
}: BoardFrameContentProps & { sectionId: string }) {
  const { topic, data, current, scope, locale } = snapshot;
  if ((topic !== "oil" && topic !== "energy") || !data?.asof)
    return <p className="empty">{labels[locale].noMetrics}</p>;
  const chapters = snapshot.config?.chapters ?? [];
  const targets = chapters.flatMap((chapter) =>
    chapter.components.flatMap((component) =>
      component.kind === "businessReport" && component.reportSection
        ? [{ section: component.reportSection, chapter: chapter.id }]
        : [],
    ),
  );
  const Page = topic === "oil" ? OilDemoPage : EnergyDemoPage;
  return (
    <Page
      data={data}
      dim={snapshot.dim}
      level={current?.level ?? scope?.level ?? "province"}
      locale={locale}
      sectionId={sectionId}
      unitName={snapshot.crumbs.at(-1)?.name ?? labels[locale].scope}
      units={snapshot.descendants}
      availableSections={targets.map(({ section }) => section)}
      onSection={(section) => {
        const target = targets.find(
          (candidate) => candidate.section === section,
        );
        if (target) onAction({ type: "chapter", id: target.chapter });
      }}
      onMetric={(key) => onAction({ type: "detail", key })}
      onUnit={(id) => onAction({ type: "unit", id })}
    />
  );
}

function StructuredBody(props: BoardFrameContentProps) {
  const { snapshot, onAction, onComponentError, onComponentRecovered } = props;
  const resetKey = JSON.stringify([
    snapshot.tabId,
    snapshot.versionId,
    snapshot.revision,
  ]);
  const { config, raw, locale, rangeStart } = snapshot;
  const zh = locale === "zh";
  const onOpen = (key: string) => onAction({ type: "detail", key });
  const chapters = config?.chapters ?? [];
  const bodyChapters = chapters.filter(
    (chapter) => !config?.topNavChapterIds?.includes(chapter.id),
  );
  return (
    <div className="binding-chapters">
      {chapters.length > 1 && bodyChapters.length > 0 && (
        <nav
          className="chapter-navigation"
          aria-label={labels[locale].chapters}
        >
          {bodyChapters.map((chapter) => (
            <button
              key={chapter.id}
              type="button"
              aria-pressed={chapter.id === snapshot.activeChapterId}
              onClick={() => onAction({ type: "chapter", id: chapter.id })}
            >
              {chapter.title || chapter.id}
            </button>
          ))}
        </nav>
      )}
      {chapters.map((chapter) => (
        <section
          key={chapter.id}
          data-chapter-id={chapter.id}
          hidden={Boolean(
            snapshot.activeChapterId && chapter.id !== snapshot.activeChapterId,
          )}
        >
          <ContentNodeBoundary
            nodeId={chapter.id}
            resetKey={resetKey}
            locale={locale}
            onError={onComponentError}
            onRecovered={onComponentRecovered}
          >
            {(chapter.components.length !== 1 ||
              chapter.components[0].kind !== "businessReport") && (
              <h2>{chapter.title}</h2>
            )}
            <div className="bound-sections">
              {chapter.components.map((component) => (
                <section
                  key={component.id}
                  data-component-id={component.id}
                  className={
                    component.kind === "businessReport"
                      ? "bound-section"
                      : "bound-section binding-component"
                  }
                  data-width={component.width}
                >
                  <ContentNodeBoundary
                    nodeId={component.id}
                    resetKey={resetKey}
                    locale={locale}
                    onError={onComponentError}
                    onRecovered={onComponentRecovered}
                  >
                    {component.kind === "businessReport" ? (
                      component.reportSection &&
                      (!snapshot.activeChapterId ||
                        chapter.id === snapshot.activeChapterId) && (
                        <ReportChapter
                          {...props}
                          sectionId={component.reportSection}
                        />
                      )
                    ) : component.kind === "notice" ? (
                      <>
                        <h3>{component.title}</h3>
                        {component.text && <p>{component.text}</p>}
                      </>
                    ) : component.kind === "legacy" ? (
                      <>
                        <h3>{component.title}</h3>
                        <LegacyBusinessBody
                          {...props}
                          snapshot={{
                            ...snapshot,
                            config: config && {
                              ...config,
                              blocks: component.legacyBlock
                                ? [component.legacyBlock]
                                : [],
                            },
                          }}
                        />
                      </>
                    ) : component.binding ? (
                      <>
                        {!(
                          ["trend", "bars", "comparison"].includes(
                            component.kind,
                          ) && component.binding.dimension === "date"
                        ) && <h3>{component.title}</h3>}
                        <BoundRows {...props} component={component} />
                      </>
                    ) : raw ? (
                      <BoundSections
                        sections={[
                          {
                            title: component.title,
                            kind:
                              component.kind === "cards" ||
                              component.kind === "kpis" ||
                              component.kind === "summary"
                                ? "kpis"
                                : component.kind === "trend" ||
                                  component.kind === "bars"
                                ? component.kind
                                : "table",
                            metrics: component.metrics ?? [],
                            width: "full",
                          },
                        ]}
                        data={raw}
                        locale={locale}
                        rangeStart={rangeStart}
                        onOpen={onOpen}
                      />
                    ) : (
                      <p role="status">
                        {zh ? "暂无指标。" : "No metrics available."}
                      </p>
                    )}
                  </ContentNodeBoundary>
                </section>
              ))}
            </div>
          </ContentNodeBoundary>
        </section>
      ))}
    </div>
  );
}

export function BoardFrameContent(props: BoardFrameContentProps) {
  const { snapshot, onAction, embedded } = props;
  const { config, locale, raw, rangeStart } = snapshot;
  const body = isEmptyCustomTab(config) ? (
    <BoardStateCard
      icon={boardTabIcon(snapshot.tabId, snapshot.tabIcon)}
      title={snapshot.tabName ?? snapshot.tabId}
      description={labels[locale].underConstruction}
    />
  ) : config?.schemaVersion === 1 && config.chapters?.length ? (
    <StructuredBody {...props} />
  ) : config?.sections?.length && raw ? (
    <BoundSections
      sections={config.sections}
      data={raw}
      locale={locale}
      rangeStart={rangeStart}
      onOpen={(key) => onAction({ type: "detail", key })}
    />
  ) : (
    <LegacyBusinessBody {...props} />
  );
  if (embedded) return body;
  return (
    <div data-theme={snapshot.dark ? "dark" : "light"}>
      <div
        className={boardTheme.page + " amoeba-v3 frame-surface"}
        data-density={snapshot.density}
        style={
          snapshot.accent
            ? ({ "--board-brand": snapshot.accent } as CSSProperties)
            : undefined
        }
      >
        <style>{styles}</style>
        <div className="board-frame-main">{body}</div>
      </div>
    </div>
  );
}

function LegacyBusinessBody({ snapshot, onAction }: BoardFrameContentProps) {
  const {
    config,
    data,
    dim,
    locale,
    rangeStart,
    topic,
    metricPath,
    current,
    crumbs,
    descendants,
    units,
    employee,
    drillTopics,
  } = snapshot;
  const t = labels[locale];
  const selected = metricPath.at(-1);
  const root = metricPath[0];
  const inspectMetric = (key: string) => onAction({ type: "metric", key });
  const selectUnit = (id: number) => onAction({ type: "unit", id });
  const setMetricPath = (keys: string[]) => onAction({ type: "trail", keys });
  if (topic === "core" && data)
    return (
      <Overview
        data={data}
        locale={locale}
        config={config}
        rangeStart={rangeStart}
        canDrill={(next) => drillTopics.includes(next)}
        onMetric={(next, key) =>
          onAction({ type: "navigateMetric", topic: next, key })
        }
      />
    );
  const groups =
    config?.metrics?.length && data
      ? configuredTopicGroups(config.metrics, data)
      : topic === "custom"
      ? []
      : topicGroups(topic, data);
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
  const topicKeys = new Set(groups.flatMap((group) => group.metric_keys));
  const leadKeys =
    topic === "core"
      ? []
      : topic === "custom"
      ? [...topicKeys]
      : topicLeadMetrics[topic].filter((key) => topicKeys.has(key));
  const displayed = new Set(leadKeys);
  if (topic === "nonoil") displayed.delete("gprate");
  const sections = [
    ...(leadKeys.length
      ? [{ category: "core", metric_keys: leadKeys, headline: true }]
      : []),
    ...groups.flatMap(({ category, metric_keys }) => {
      const keys = metric_keys.filter((key) => {
        if (displayed.has(key)) return false;
        displayed.add(key);
        return true;
      });
      return keys.length || category === "pay"
        ? [{ category, metric_keys: keys, headline: false }]
        : [];
    }),
  ];
  const reportGroup = (group: (typeof sections)[number]) =>
    data && (
      <div
        className="report-group"
        key={group.category + (group.headline ? "-lead" : "")}
      >
        <TopicMetricGroup
          overview={data}
          keys={group.metric_keys.filter((key) => !isOffer(key))}
          category={group.category}
          locale={locale}
          selectedKey={trail[0]}
          headline={group.headline}
          budget={topic === "finance"}
          compact={topic === "nonoil"}
          title={
            !group.headline && topic === "nonoil" && group.category === "ops"
              ? locale === "zh"
                ? "经营指标明细"
                : "Operating metric details"
              : undefined
          }
          onOpen={inspectMetric}
        />
        {group.category === "pay" && data.asof && (
          <EmployeeRanking
            result={{
              ...employee,
              reload: () => onAction({ type: "retryEmployee" }),
            }}
            period={data.asof.slice(0, 7)}
            units={units}
            locale={locale}
            onSelect={selectUnit}
          />
        )}
      </div>
    );
  const supportingSections = sections.filter(({ headline }) => !headline);
  const offerKeys =
    topic === "finance"
      ? supportingSections.flatMap(({ metric_keys }) =>
          metric_keys.filter(isOffer),
        )
      : [];
  const sideSections =
    topic === "finance"
      ? []
      : topic === "nonoil"
      ? [
          {
            category: "ops",
            metric_keys: supportingSections.flatMap(
              ({ metric_keys }) => metric_keys,
            ),
            headline: false,
          },
        ].filter(({ metric_keys }) => metric_keys.length > 0)
      : supportingSections;
  const report =
    data?.asof &&
    (topic === "oil" || topic === "energy") &&
    !config?.metrics?.length &&
    (config?.blocks ?? defaultTopicBlocks).includes("details") ? (
      <BusinessReport
        key={topic}
        topic={topic}
        data={data}
        dim={dim}
        level={current?.level ?? "province"}
        locale={locale}
        onMetric={(key) => onAction({ type: "detail", key })}
      />
    ) : null;
  let content: ReactNode;
  if (data && card) {
    const kpis = sections.filter(({ headline }) => headline).map(reportGroup);
    const gross = topic === "finance" && (
      <GrossProfitPanel
        data={data}
        locale={locale}
        title={locale === "zh" ? "业务毛利情况" : "Gross profit by business"}
      />
    );
    const trend = (
      <TrendPanel
        cards={[card]}
        locale={locale}
        asof={data.asof}
        start={dim === "range" ? rangeStart : undefined}
        detailTitle={`${
          dim === "range" ? t.rangeTrend : t.trend
        } · ${metricName(card, locale)}`}
      />
    );
    const details = sideSections.length > 0 && (
      <div className="topic-workspace-panel">
        {sideSections.map(reportGroup)}
      </div>
    );
    const discounts = offerKeys.length > 0 && (
      <div className="topic-workspace-panel">
        <OfferTable
          overview={data}
          keys={offerKeys}
          locale={locale}
          selectedKey={card.metric_key}
          onOpen={inspectMetric}
          chartStyle={config?.chartStyle}
        />
      </div>
    );
    const ranks =
      current?.level !== "station" &&
      descendants.length > 0 &&
      // Ranking units on invented figures would mislead; say so instead.
      (isDemoCard(card) ? (
        <div className="section-head">
          <h2>{t.ranks}</h2>
          <span className="caption">{t.demoNoRank}</span>
        </div>
      ) : (
        <div className={topic === "nonoil" ? "topic-rank-strip" : undefined}>
          <RankLists
            units={descendants}
            level={current?.level}
            card={card}
            dim={dim}
            values={data?.unit_values}
            locale={locale}
            onSelect={selectUnit}
          />
        </div>
      ));
    const drilldown = (
      <section className="metric-focus" aria-label={t.metric}>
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
          <button
            className="focus-action"
            onClick={() => onAction({ type: "detail", key: card.metric_key })}
          >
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
    );
    const financeDetails =
      topic === "finance" && supportingSections.map(reportGroup);
    const station = current?.level === "station" && (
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
    );
    const blocks = config?.blocks ?? defaultTopicBlocks;
    const baseline = defaultTopicBlocks.filter((block) =>
      block === "gross" || block === "discounts" ? topic === "finance" : true,
    );
    content = [baseline.join(","), defaultTopicBlocks.join(",")].includes(
      blocks.join(","),
    ) ? (
      <>
        {kpis}
        {report}
        <div
          className={
            topic === "finance" ? "topic-workspace finance" : "topic-workspace"
          }
          data-has-side={Boolean(details || discounts)}
        >
          <div className="topic-workspace-column">
            {gross}
            {trend}
          </div>
          {details}
          {discounts}
        </div>
        {ranks}
        {drilldown}
        {financeDetails}
        {station}
      </>
    ) : (
      renderBlocks(blocks, {
        kpis,
        gross,
        trend,
        details: report ? (
          <>
            {report}
            {details}
          </>
        ) : (
          details || financeDetails
        ),
        discounts,
        ranks,
        drilldown,
        station,
      })
    );
  }
  return content ?? report ?? <p className="empty">{t.noMetrics}</p>;
}

function useTabBindings(
  tab: V3BoardDesign["tabs"][number] | undefined,
  scope: {
    currentId: number | null;
    asof: string;
    dim: AmoebaDim;
    rangeStart?: string;
  },
  enabled: boolean,
  activeChapterId: string | undefined,
  refresh: number,
) {
  const key = tab
    ? [
        tab.id,
        tab.versionId,
        scope.currentId,
        scope.asof,
        scope.dim,
        scope.rangeStart,
      ].join(":")
    : undefined;
  const versionId = tab?.versionId;
  const [selection, setSelection] = useState<{
    key?: string;
    filters: ActiveFilters;
  }>({ filters: {} });
  const filters = selection.key === key ? selection.filters : {};
  const components =
    tab?.config?.chapters?.find((chapter) => chapter.id === activeChapterId)
      ?.components ?? [];
  const plans =
    enabled && tab && versionId
      ? components.flatMap((component) => {
          const binding = component.binding;
          if (!binding) return [];
          const date = binding.filters?.date
            ? filters.date?.[binding.filters.date]
            : undefined;
          const site = binding.filters?.site
            ? filters.site?.[binding.filters.site]
            : undefined;
          const department = binding.filters?.department
            ? filters.department?.[binding.filters.department]
            : undefined;
          const body = {
            mode: tab.versionMode ?? "published",
            revision: tab.revision ?? 0,
            department_id: scope.currentId,
            date_from:
              binding.period === "monthToDate" || scope.dim === "m"
                ? scope.asof.slice(0, 7) + "-01"
                : scope.dim === "y"
                ? scope.asof.slice(0, 4) + "-01-01"
                : scope.dim === "range"
                ? scope.rangeStart ?? scope.asof
                : scope.asof,
            date_to: scope.asof,
            filters: {
              date: typeof date === "string" ? date : undefined,
              site: typeof site === "number" ? site : undefined,
              department:
                typeof department === "number" ? department : undefined,
            },
          };
          return [{ target: tab.id, versionId, id: binding.id, body, refresh }];
        })
      : [];
  type Plan = (typeof plans)[number];
  const signature = JSON.stringify(plans);
  const [results, setResults] = useState<
    Record<string, { key: string; value: BindingData }>
  >({});
  const [cacheEpoch, setCacheEpoch] = useState("");
  const [deniedEpoch, setDeniedEpoch] = useState<string>();
  const requests = useRef(new Map<string, AbortController>());
  const epoch = enabled
    ? JSON.stringify([key, tab?.revision, tab?.versionMode, refresh])
    : "";
  const accessDenied = enabled && deniedEpoch === epoch;
  useEffect(() => {
    const active = requests.current;
    return () => {
      active.forEach((controller) => controller.abort());
      active.clear();
    };
  }, []);

  useEffect(() => {
    const active = requests.current;
    if (cacheEpoch !== epoch) {
      active.forEach((controller) => controller.abort());
      active.clear();
      setResults({});
      setCacheEpoch(epoch);
      return;
    }
    if (accessDenied) return;
    const requested: Plan[] = JSON.parse(signature);
    const needed = new Set(requested.map((plan) => JSON.stringify(plan)));
    for (const [id, controller] of active) {
      if (!needed.has(id)) {
        controller.abort();
        active.delete(id);
      }
    }
    for (const plan of requested) {
      if (active.size >= 4) break;
      const planKey = JSON.stringify(plan);
      if (active.has(planKey) || results[plan.id]?.key === planKey) continue;
      const controller = new AbortController();
      active.set(planKey, controller);
      const storeResult = (value: BindingData) => {
        if (controller.signal.aborted) return;
        active.delete(planKey);
        setResults((prior) => ({
          ...prior,
          [plan.id]: { key: planKey, value },
        }));
      };
      void queryDesignBinding(
        plan.target,
        plan.versionId,
        plan.id,
        plan.body,
        controller.signal,
      ).then(storeResult, (error: unknown) => {
        if (controller.signal.aborted) return;
        if (isBoardAccessError(error)) {
          active.forEach((request) => request.abort());
          active.clear();
          setResults({});
          setDeniedEpoch(epoch);
        } else {
          storeResult("unavailable");
        }
      });
    }
  }, [accessDenied, cacheEpoch, epoch, results, signature]);
  const bindings = Object.fromEntries(
    plans.map((plan) => {
      const result = results[plan.id];
      return [
        plan.id,
        !accessDenied &&
        cacheEpoch === epoch &&
        result?.key === JSON.stringify(plan)
          ? result.value
          : "loading",
      ];
    }),
  );
  function applyFilter(action: Extract<BoardFrameAction, { type: "filter" }>) {
    if (!components.some(({ emit }) => emit?.[action.dimension] === action.id))
      return;
    setSelection((prior) => {
      const state = prior.key === key ? prior.filters : {};
      const values = { ...state[action.dimension] };
      if (action.value === null) delete values[action.id];
      else values[action.id] = action.value;
      return { key, filters: { ...state, [action.dimension]: values } };
    });
  }
  return { bindings, filters, applyFilter, accessDenied };
}

function ScopedBoard({
  units,
  locale,
  reloadHierarchy,
  hierarchyFailed,
  design,
}: {
  units: AmoebaBusinessUnit[];
  locale: Locale;
  reloadHierarchy: () => void;
  hierarchyFailed: boolean;
  design?: V3BoardDesign;
}) {
  const { isDark } = useTheme();
  const timeZone = useResolvedServerTimezone();
  const t = labels[locale];
  const { t: translate } = useTranslation();
  const [drawer, setDrawer] = useState<{
    card: AmoebaMetricCard;
    tabId: string | undefined;
    config: V3TabConfig | undefined;
  } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [printRequest, setPrintRequest] = useState(0);
  const [readyFrame, setReadyFrame] = useState<BoardFrameSnapshot | null>(null);
  const visibility = useBoardTree();
  const [selection, select] = useState<number | null>(null);
  const contentScroll = useRef<HTMLDivElement>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const {
    dim,
    asof,
    start,
    rangeStart,
    setDim,
    select: selectPeriod,
    initialDay,
    requestedDay,
  } = useBoardPeriod();
  const automaticScope = useRef<number | null | undefined>(undefined);
  function selectUnit(id: number | null) {
    setDrawer(null);
    select(id);
    if (contentScroll.current) contentScroll.current.scrollTop = 0;
  }
  const [legacyTopic, setTopic] = useState<Topic>("core");
  const businessTabs = design?.tabs.filter((tab) => tab.enabled);
  const activeBusinessTab =
    businessTabs?.find((tab) => tab.id === design?.tabId) ?? businessTabs?.[0];
  const config = activeBusinessTab?.config ?? undefined;
  const [chapterSelection, setChapterSelection] = useState<{
    tabId: string;
    versionId?: string | null;
    chapterId: string;
  }>();
  const registeredChapters = topNavChapters(config);
  const chapterId =
    chapterSelection?.tabId === activeBusinessTab?.id &&
    (registeredChapters.length === 0 ||
      chapterSelection?.versionId === activeBusinessTab?.versionId)
      ? chapterSelection?.chapterId
      : undefined;
  const activeChapterId =
    config?.chapters?.find((chapter) => chapter.id === chapterId)?.id ??
    registeredChapters[0]?.id ??
    config?.chapters?.[0]?.id;
  const activeReport = config?.chapters
    ?.find((chapter) => chapter.id === activeChapterId)
    ?.components.some((component) => component.kind === "businessReport");
  const hasLegacyBody = config?.chapters?.some((chapter) =>
    chapter.components.some((component) => component.kind === "legacy"),
  );
  const usesBindings = Boolean(
    config?.sections?.length ||
      config?.chapters?.some((chapter) =>
        chapter.components.some(
          (component) => (component.metrics?.length ?? 0) > 0,
        ),
      ),
  );
  const mcpOnly = usesBindings || Boolean(design?.editingTab);
  const topic = design
    ? templateTopic(config?.template) ?? "custom"
    : legacyTopic;
  const businessReport = hasBusinessReport(topic, config);
  const metricSource = activeReport
    ? "business"
    : usesBindings
    ? "mcp"
    : businessReport
    ? "business"
    : mcpOnly
    ? "mcp"
    : undefined;
  const composed = Boolean(design);
  const boards = useSharedBoards(composed);
  const reloadBoards = boards.reload;
  useEffect(() => {
    if (!composed) return;
    const onVisibility = () => {
      if (document.visibilityState === "visible") reloadBoards();
    };
    const onHistoryReturn = (event: PageTransitionEvent) => {
      if (event.persisted) reloadBoards();
    };
    window.addEventListener("focus", reloadBoards);
    window.addEventListener("pageshow", onHistoryReturn);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", reloadBoards);
      window.removeEventListener("pageshow", onHistoryReturn);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [composed, reloadBoards]);
  const [localStaticId, setLocalStaticId] = useState<string | null>(null);
  const controlledStatic = design?.staticId !== undefined;
  const sharedId = controlledStatic ? design.staticId : localStaticId;
  const tabsId = useId();
  const tabStrip = useRef<HTMLDivElement>(null);
  const topicJump = useRef<HTMLButtonElement>(null);
  const [topicMenuOpen, setTopicMenuOpen] = useState(false);
  const staticTrigger = useRef<HTMLButtonElement>(null);
  const [staticMenuOpen, setStaticMenuOpen] = useState(false);
  const [metricPath, setMetricPath] = useState<string[]>(["oil"]);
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
  const levelTargets = levels.map((level) => ({
    level,
    unit:
      path.find((node) => node.level === level) ??
      descendants.find((node) => node.level === level),
  }));
  const peers = current
    ? units.filter(
        (unit) =>
          unit.level === current.level && unit.parent_id === current.parent_id,
      )
    : [];
  const levelLabel = (level: Level) =>
    level === "area" || level === "station"
      ? translate(`amoeba.workspace.levels.${level}`)
      : t[level];
  const overview = useBoardOverview({
    enabled: !isEmptyCustomTab(config),
    source: metricSource,
    dept: currentId,
    dim,
    asof,
    rangeStart,
    includeUnitValues:
      (!usesBindings || hasLegacyBody || !!activeReport) &&
      topic !== "core" &&
      current?.level !== "station",
  });
  const raw = overview.data;
  const scopeAccessError =
    isBoardAccessError(overview.error) || isBoardAccessError(visibility.error);
  const { bindings, filters, applyFilter, accessDenied } = useTabBindings(
    activeBusinessTab,
    { currentId, asof, dim, rangeStart },
    !sharedId && !hierarchyFailed && !scopeAccessError,
    activeChapterId,
    refreshKey,
  );
  const accessError = scopeAccessError || accessDenied;
  const onAccessRevoked = design?.onAccessRevoked;
  useEffect(() => {
    if (accessDenied) {
      setDrawer(null);
      onAccessRevoked?.();
    }
  }, [accessDenied, onAccessRevoked]);
  const employee = useEmployeeRanking(
    currentId,
    (!mcpOnly || hasLegacyBody) && topic === "pay" && !sharedId
      ? raw?.asof?.slice(0, 7) ?? ""
      : "",
  );
  const missingDay =
    dim === "d" &&
    raw?.asof === asof &&
    !Object.values(raw.metrics).some((card) => card.dims.d != null);
  const latest = raw?.latest_reported_date;
  const earlierDay = missingDay && latest && latest < asof ? latest : null;
  useEffect(() => {
    if (!initialDay || !earlierDay || sharedId || hierarchyFailed) return;
    automaticScope.current = currentId;
    selectPeriod({ dim: "d", anchor: earlierDay, requestedDay: asof });
  }, [
    initialDay,
    earlierDay,
    sharedId,
    hierarchyFailed,
    currentId,
    asof,
    selectPeriod,
  ]);
  const automaticDay =
    dim === "d" && requestedDay && automaticScope.current === currentId
      ? requestedDay
      : null;
  // Example cards belong to the original preset views.
  const data = useMemo(
    () =>
      raw && !activeReport && (!mcpOnly || metricSource === "business")
        ? withDemoFill(raw)
        : raw,
    [raw, activeReport, mcpOnly, metricSource],
  );
  const onMetricsChange = design?.onMetricsChange;
  useEffect(() => {
    if (data) onMetricsChange?.(data.metrics);
  }, [data, onMetricsChange]);
  const selected = metricPath.at(-1);
  const root = metricPath[0];
  const [lastBoards, setLastBoards] = useState(boards.data);
  const visibleBoards =
    boards.data ?? (!design && boards.loading ? lastBoards : null);
  const shared = visibleBoards?.find((board) => board.id === sharedId);
  const staticTabs = (visibleBoards ?? []).map((board) => ({
    key: "shared-" + board.id,
    icon: defaultTabIcon,
    label:
      board.name === board.filename
        ? board.filename.replace(/\.html?$/i, "") || board.filename
        : board.name,
  }));
  const hasStaticTabs = staticTabs.length > 0;
  useEffect(() => {
    if (!boards.loading && !hasStaticTabs) setStaticMenuOpen(false);
  }, [boards.loading, hasStaticTabs]);
  const tabs = businessTabs
    ? businessTabs.map((tab) => ({
        key: tab.id,
        label: tab.name,
        icon: boardTabIcon(tab.id, tab.icon),
      }))
    : [
        ...topics.map((key) => ({
          key: String(key),
          label: t[key],
          icon: boardTabIcon(key),
        })),
        ...staticTabs,
      ];
  const requestedTab = design?.tabId;
  const onTabChange = design?.onTabChange;
  const onStaticChange = design?.onStaticChange;
  const fallbackTabId = activeBusinessTab?.id;
  useEffect(() => {
    if (fallbackTabId && requestedTab !== fallbackTabId)
      onTabChange?.(fallbackTabId);
  }, [fallbackTabId, requestedTab, onTabChange]);
  useEffect(() => {
    if (!sharedId || shared || boards.loading) return;
    if (!controlledStatic) setLocalStaticId(null);
    onStaticChange?.(null);
  }, [sharedId, shared, boards.loading, controlledStatic, onStaticChange]);
  const activeTab = shared
    ? "shared-" + shared.id
    : design
    ? fallbackTabId
    : topic;
  const drawerCard =
    drawer && drawer.tabId === activeTab && drawer.config === config
      ? drawer.card
      : null;
  useEffect(() => {
    if (drawer && !drawerCard) setDrawer(null);
  }, [drawer, drawerCard]);
  const demoDrawer = drawerCard && isDemoCard(drawerCard);
  const activeIndex = tabs.findIndex(({ key }) => key === activeTab);
  useEffect(() => {
    const strip = tabStrip.current;
    const selectedTab = strip?.querySelector('[aria-selected="true"]');
    if (!strip || !selectedTab) return;
    const track = strip.getBoundingClientRect();
    const chip = selectedTab.closest('[data-selected="true"]') ?? selectedTab;
    const tab = chip.getBoundingClientRect();
    if (tab.left < track.left) strip.scrollLeft += tab.left - track.left;
    else if (tab.right > track.right)
      strip.scrollLeft += tab.right - track.right;
  }, [activeTab, tabs.length, registeredChapters.length]);

  function toggleStaticMenu(next: boolean) {
    if (next) reloadBoards();
    setStaticMenuOpen(next);
  }

  function changeTab(key: string) {
    setDrawer(null);
    if (contentScroll.current) contentScroll.current.scrollTop = 0;
    const nextTab = businessTabs?.find((tab) => tab.id === key);
    if (key !== activeTab && topNavChapters(nextTab?.config).length > 0)
      setChapterSelection(undefined);
    const next = design
      ? templateTopic(nextTab?.config?.template)
      : templateTopic(key);
    if (!nextTab && staticTabs.some((tab) => tab.key === key)) {
      const id = key.slice("shared-".length);
      if (!controlledStatic) setLocalStaticId(id);
      onStaticChange?.(id);
      return;
    }
    if (!controlledStatic) setLocalStaticId(null);
    onStaticChange?.(null);
    if (nextTab) onTabChange?.(nextTab.id);
    if (!design && next) setTopic(next);
    const nextGroups =
      nextTab?.config?.metrics?.length && data
        ? configuredTopicGroups(nextTab.config.metrics, data)
        : next
        ? topicGroups(next, data)
        : [];
    const keys = nextGroups.flatMap((group) => group.metric_keys);
    if (!keys.includes(root))
      setMetricPath(
        selected && keys.includes(selected) ? [selected] : keys.slice(0, 1),
      );
  }
  function drillTarget(next: Topic) {
    return design ? businessTabs?.find((tab) => tab.id === next)?.id : next;
  }
  const snapshotKeys = new Set(
    config?.chapters?.flatMap((chapter) =>
      chapter.components.flatMap((component) =>
        component.binding ? [] : component.metrics ?? [],
      ),
    ) ??
      config?.sections?.flatMap((section) => section.metrics) ??
      [],
  );
  const snapshotData =
    usesBindings && raw
      ? {
          asof: raw.asof,
          dim: raw.dim,
          period_days: raw.period_days,
          groups: [],
          metrics: Object.fromEntries(
            Object.entries(raw.metrics).filter(([key]) =>
              snapshotKeys.has(key),
            ),
          ),
        }
      : null;
  const needsLegacyData = !usesBindings || hasLegacyBody || activeReport;
  const snapshotJson = JSON.stringify({
    tabId: activeBusinessTab?.id ?? topic,
    tabName: activeBusinessTab?.name,
    tabIcon: activeBusinessTab?.icon ?? undefined,
    activeChapterId,
    versionId: activeBusinessTab?.versionId ?? "",
    revision: activeBusinessTab?.revision ?? 0,
    locale,
    dim,
    asof,
    start,
    requestedAsOf: requestedDay ?? asof,
    resolution:
      requestedDay && requestedDay !== asof ? "latestReported" : "requested",
    timeZone,
    mode: activeBusinessTab?.versionMode ?? "published",
    scope: { departmentId: currentId, level: current?.level },
    rangeStart,
    config,
    data: needsLegacyData ? data : null,
    raw: snapshotData,
    topic,
    current,
    crumbs,
    dark: isDark,
    descendants: needsLegacyData ? descendants : [],
    units: needsLegacyData ? units : [],
    metricPath: needsLegacyData ? metricPath : [],
    bindings,
    filters,
    accent: design?.frame?.accent,
    density: design?.frame?.density,
    drillTopics: topics.filter((item) => Boolean(drillTarget(item))),
    employee: {
      data: employee.data,
      loading: employee.loading,
      error: employee.error ? { message: employee.error.message } : null,
    },
  });
  const snapshot = useMemo<BoardFrameSnapshot>(
    () => JSON.parse(snapshotJson),
    [snapshotJson],
  );
  const frameVisible =
    !shared &&
    !!config &&
    !!activeBusinessTab?.versionId &&
    !overview.loading &&
    !hierarchyFailed &&
    !accessError &&
    (!overview.error || (!activeReport && Boolean(config.chapters?.length)));
  const frameReady = readyFrame === snapshot;
  const onPreviewPending = design?.onPreviewPending;
  useLayoutEffect(() => {
    setReadyFrame(null);
    onPreviewPending?.();
  }, [frameVisible, onPreviewPending, snapshot]);
  function handleBodyAction(action: BoardFrameAction) {
    switch (action.type) {
      case "chapter":
        selectChapter(action.id);
        break;
      case "filter":
        applyFilter(action);
        break;
      case "unit":
        if (units.some((unit) => unit.department_id === action.id))
          selectUnit(action.id);
        break;
      case "retryEmployee":
        if ((!mcpOnly || hasLegacyBody) && topic === "pay") employee.reload();
        break;
      case "metric":
        if (data?.metrics[action.key]) setMetricPath([action.key]);
        break;
      case "trail":
        if (action.keys.every((key) => data?.metrics[key]))
          setMetricPath(action.keys);
        break;
      case "detail": {
        const card = data?.metrics[action.key];
        if (card) setDrawer({ card, tabId: activeTab, config });
        break;
      }
      case "navigateMetric": {
        const next = topics.find((item) => item === action.topic);
        const target = next && drillTarget(next);
        if (target && data?.metrics[action.key]) {
          changeTab(target);
          setMetricPath([action.key]);
        }
      }
    }
  }
  function selectChapter(id: string) {
    if (
      activeBusinessTab &&
      config?.chapters?.some((chapter) => chapter.id === id)
    ) {
      setDrawer(null);
      if (contentScroll.current) contentScroll.current.scrollTop = 0;
      setChapterSelection({
        tabId: activeBusinessTab.id,
        versionId: activeBusinessTab.versionId,
        chapterId: id,
      });
    }
  }
  return (
    <>
      <header className={header.header}>
        <div className={header.mast}>
          <div className={header.brand}>
            <img src={brandMark} width={46} height={46} alt="" />
            <h1>{design?.frame?.title || t.title}</h1>
          </div>
          {!shared && (
            <>
              {raw &&
                !overview.loading &&
                !hierarchyFailed &&
                !overview.error &&
                !accessError && (
                  <span className={header.status}>
                    {translate("amoeba.workspace.running")}
                  </span>
                )}
              <div className={header.date}>
                <b>{translate("amoeba.workspace.businessDate")}</b>
                <BoardPeriodPicker />
              </div>
              {units.length > 0 && (
                <div
                  className={header.levels}
                  role="group"
                  aria-label={translate("amoeba.workspace.organizationLevel")}
                >
                  {levelTargets.map(
                    ({ level, unit }) =>
                      unit && (
                        <button
                          key={level}
                          type="button"
                          aria-pressed={current?.level === level}
                          onClick={() => selectUnit(unit.department_id)}
                        >
                          {levelLabel(level)}
                        </button>
                      ),
                  )}
                </div>
              )}
            </>
          )}
        </div>
        <div
          className={header.topics}
          hidden={tabs.length === 0 && staticTabs.length === 0}
        >
          <div
            className={header.strip}
            ref={tabStrip}
            role="tablist"
            aria-label={t.topics}
          >
            {tabs.map(({ key, label, icon }, index) => {
              const selected = key === activeTab;
              const registrations = topNavChapters(
                businessTabs?.[index]?.config,
              );
              const activeBadge = selected && (
                <span className={header.activeBadge} aria-hidden>
                  {translate("amoeba.workspace.tabInUse")}
                </span>
              );
              const tabButton = (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  id={tabsId + key}
                  aria-selected={key === activeTab}
                  aria-controls={tabsId + "-panel"}
                  tabIndex={
                    key === activeTab || (activeIndex < 0 && index === 0)
                      ? 0
                      : -1
                  }
                  onClick={() => {
                    changeTab(key);
                    if (selected && registrations.length === 1)
                      selectChapter(registrations[0].id);
                  }}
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
                  <span className={header.tabIcon} aria-hidden>
                    {icon}
                  </span>
                  {label}
                  {registrations.length < 2 && activeBadge}
                </button>
              );
              if (registrations.length < 2) return tabButton;
              const activeRegistered = registrations.find(
                (chapter) => chapter.id === activeChapterId,
              );
              return (
                <div
                  className={header.chapterChip}
                  data-selected={selected}
                  key={key}
                >
                  {tabButton}
                  {activeBadge}
                  {selected && (
                    <select
                      className={header.chapterTrigger}
                      aria-label={t.switchChapter}
                      aria-controls={tabsId + "-panel"}
                      value={activeRegistered?.id ?? ""}
                      onChange={(event) =>
                        selectChapter(event.currentTarget.value)
                      }
                    >
                      {!activeRegistered && (
                        <option value="" hidden>
                          {t.chapters}
                        </option>
                      )}
                      {registrations.map((chapter) => (
                        <option key={chapter.id} value={chapter.id}>
                          {chapter.title || chapter.id}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
            {design && hasStaticTabs && (
              <Dropdown
                autoFocus
                destroyOnHidden
                trigger={["click"]}
                open={staticMenuOpen && !boards.loading}
                onOpenChange={toggleStaticMenu}
                menu={{
                  "aria-label": t.shared,
                  selectable: true,
                  selectedKeys: shared ? ["shared-" + shared.id] : [],
                  items: staticTabs.map(({ key, label }) => ({ key, label })),
                  onClick: ({ key }) => {
                    changeTab(key);
                    setStaticMenuOpen(false);
                    staticTrigger.current?.focus({ preventScroll: true });
                  },
                }}
              >
                <button
                  type="button"
                  ref={staticTrigger}
                  className={header.more}
                  aria-haspopup="menu"
                  aria-expanded={staticMenuOpen && !boards.loading}
                  aria-label={t.shared}
                  title={t.shared}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      toggleStaticMenu(true);
                    }
                  }}
                >
                  <EllipsisVertical size={18} aria-hidden />
                </button>
              </Dropdown>
            )}
          </div>
          {!design && (
            <button
              type="button"
              className={header.more}
              aria-haspopup="dialog"
              onClick={() => setConfirmLeave(true)}
              aria-label={t.upload}
              title={t.upload}
            >
              <EllipsisVertical size={18} aria-hidden />
            </button>
          )}
          {tabs.length > 0 && (
            <Dropdown
              autoFocus
              destroyOnHidden
              trigger={["click"]}
              placement="bottomLeft"
              overlayClassName="topic-menu-panel"
              getPopupContainer={(trigger) =>
                trigger.closest<HTMLElement>(".amoeba-v3") ?? document.body
              }
              open={topicMenuOpen}
              onOpenChange={setTopicMenuOpen}
              menu={{
                "aria-label": t.jumpTopic,
                selectable: true,
                selectedKeys: activeTab ? [activeTab] : [],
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
                className={header.jump}
                title={t.jumpTopic}
                aria-label={
                  tabs[activeIndex]
                    ? `${t.jumpTopic} · ${tabs[activeIndex].label}`
                    : t.jumpTopic
                }
                aria-haspopup="menu"
                aria-expanded={topicMenuOpen}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    setTopicMenuOpen(true);
                  }
                }}
              >
                <Layers size={14} aria-hidden />
              </button>
            </Dropdown>
          )}
        </div>
        <div className={header.scopeBar}>
          {shared ? (
            <h2 className={header.sharedTitle}>{shared.name}</h2>
          ) : (
            <>
              <nav className={header.path} aria-label={t.select}>
                {crumbs.length === 0 ? (
                  <strong>{t.scope}</strong>
                ) : (
                  (roots.length !== 1 || !current) && (
                    <button onClick={() => selectUnit(null)}>{t.scope}</button>
                  )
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

              {peers.length > 1 && (
                <select
                  className={header.peers}
                  aria-label={translate("amoeba.workspace.switchPeer")}
                  value={currentId ?? ""}
                  onChange={(event) => selectUnit(Number(event.target.value))}
                >
                  {peers.map((unit) => (
                    <option key={unit.department_id} value={unit.department_id}>
                      {unit.name}
                    </option>
                  ))}
                </select>
              )}
              <OrganizationPicker
                departments={units.length ? units : departments ?? []}
                value={currentId}
                onSelect={selectUnit}
              />
              {current && (
                <span className={header.levelBadge}>
                  {translate("amoeba.workspace.levelBadge", {
                    level: levelLabel(current.level),
                  })}
                </span>
              )}
            </>
          )}
          <div className={header.actions}>
            {!shared && (
              <>
                <Button
                  aria-label={t.refresh}
                  title={t.refresh}
                  icon={<RefreshCw size={14} aria-hidden />}
                  onClick={() => {
                    if (automaticDay) selectPeriod(undefined);
                    overview.reload();
                    if ((!mcpOnly || hasLegacyBody) && topic === "pay")
                      employee.reload();
                    reloadHierarchy();
                    visibility.reload();
                    if (boards.data) setLastBoards(boards.data);
                    boards.reload();
                    setRefreshKey((n) => n + 1);
                  }}
                />
                {activeIndex >= 0 && (
                  <button
                    type="button"
                    aria-label={t.print}
                    title={t.print}
                    disabled={Boolean(
                      activeBusinessTab?.versionId &&
                        (!frameVisible || !frameReady),
                    )}
                    onClick={() =>
                      frameVisible
                        ? setPrintRequest((last) => last + 1)
                        : window.print()
                    }
                  >
                    <Printer size={15} aria-hidden />
                  </button>
                )}
              </>
            )}
            {activeIndex >= 0 && (
              <div className={header.pager}>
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
            )}
          </div>
        </div>
      </header>
      <div
        className={shared ? "board-content shared-content" : "board-content"}
        data-frame={frameVisible || undefined}
        aria-busy={
          !shared &&
          (!design || !!config) &&
          !hierarchyFailed &&
          overview.loading
            ? true
            : undefined
        }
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
          aria-labelledby={
            !design || (!shared && activeTab) ? tabsId + activeTab : undefined
          }
          aria-label={
            design
              ? shared?.name ?? (!activeTab ? t.topics : undefined)
              : undefined
          }
        >
          {shared ? (
            <SharedBoardView
              board={shared}
              key={shared.id + ":" + refreshKey}
            />
          ) : design && !config ? (
            <BoardStateCard
              icon={boardTabIcon(
                activeBusinessTab?.id ?? "",
                activeBusinessTab?.icon,
              )}
              title={activeBusinessTab?.name ?? t.noEnabledTabs}
              description={activeBusinessTab ? t.underConstruction : undefined}
            />
          ) : (
            <>
              {config?.heading && (
                <h2 className="design-tab-heading">{config.heading}</h2>
              )}
              {raw &&
                !hierarchyFailed &&
                (automaticDay || (earlierDay && !initialDay)) && (
                  <div className="report-date-note" role="status">
                    <span>
                      {locale === "zh"
                        ? `${automaticDay ?? asof} 暂无实绩。${
                            automaticDay
                              ? `当前显示最近有实绩的营业日 ${asof}。`
                              : ""
                          }`
                        : `No actuals reported for ${automaticDay ?? asof}.${
                            automaticDay
                              ? ` Showing the latest reported day, ${asof}.`
                              : ""
                          }`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        selectPeriod({
                          dim: "d",
                          anchor: automaticDay ?? earlierDay!,
                        })
                      }
                    >
                      {automaticDay
                        ? locale === "zh"
                          ? `查看 ${automaticDay}`
                          : `View ${automaticDay}`
                        : locale === "zh"
                        ? `查看最近有实绩日 ${earlierDay}`
                        : `View latest reported day ${earlierDay}`}
                    </button>
                  </div>
                )}
              {visibility.data?.restricted && (
                <p className="caption">{t.restricted}</p>
              )}
              {hierarchyFailed ? (
                <BoardStateCard
                  title={t.failed}
                  description={t.loadHint}
                  retry={{ label: t.retry, run: reloadHierarchy }}
                />
              ) : overview.loading ? (
                <PumpjackLoader />
              ) : accessError ||
                (overview.error &&
                  (activeReport || !config?.chapters?.length)) ? (
                <BoardStateCard
                  title={t.failed}
                  description={
                    mcpOnly
                      ? locale === "zh"
                        ? "无法读取阿米巴 MCP 指标数据。"
                        : "Could not load metrics from Amoeba MCP."
                      : t.loadHint
                  }
                  retry={{
                    label: t.retry,
                    run: () => {
                      overview.reload();
                      if (visibility.error) visibility.reload();
                      if (accessDenied) setRefreshKey((key) => key + 1);
                    },
                  }}
                />
              ) : activeBusinessTab?.versionId ? (
                <BoardContentFrame
                  snapshot={snapshot}
                  onAction={handleBodyAction}
                  onRendered={(versionId, revision) => {
                    setReadyFrame(snapshot);
                    design?.onPreviewRendered?.(versionId, revision);
                  }}
                  onError={(versionId, revision) => {
                    setReadyFrame(null);
                    design?.onPreviewError?.(versionId, revision);
                  }}
                  onInvalidated={() => {
                    setReadyFrame(null);
                    onPreviewPending?.();
                  }}
                  title={activeBusinessTab.name}
                  printRequest={printRequest}
                />
              ) : (
                <BoardFrameContent
                  snapshot={snapshot}
                  onAction={handleBodyAction}
                  embedded
                />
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
          source={metricSource}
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

export default function BoardV3({ design }: { design?: V3BoardDesign } = {}) {
  const locale = useBoardLocale();
  const hierarchy = useBusinessHierarchy();
  const [lastUnits, setLastUnits] = useState<AmoebaBusinessUnit[] | null>(null);
  const units = hierarchy.data ?? (hierarchy.loading ? lastUnits : null);
  return (
    <main
      className="amoeba-v3"
      data-composed={design ? true : undefined}
      data-density={design?.frame?.density}
      data-header-style={design?.frame?.headerStyle}
      style={
        design?.frame?.accent && design.frame.accent !== "#c8102e"
          ? ({
              "--board-brand": design.frame.accent,
              "--board-brand-soft":
                "color-mix(in srgb,var(--board-brand) 9%,var(--board-card))",
              "--board-brand-line":
                "color-mix(in srgb,var(--board-brand) 23%,var(--board-line))",
            } as CSSProperties)
          : undefined
      }
    >
      <style>{styles}</style>
      {hierarchy.loading && !units ? (
        <PumpjackLoader />
      ) : (
        <ScopedBoard
          design={design}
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
