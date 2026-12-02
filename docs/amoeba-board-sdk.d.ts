declare module "@kunlun/board" {
  import type { CSSProperties, ReactElement } from "react";

  export type AmoebaDim = "d" | "m" | "y" | "range";

  export interface AmoebaDepartmentNode {
    department_id: number;
    parent_id: number | null;
    name: string;
  }

  export interface AmoebaTree {
    departments: AmoebaDepartmentNode[];
    restricted: boolean;
  }

  export interface AmoebaBusinessUnit extends AmoebaDepartmentNode {
    level: "province" | "branch" | "area" | "station";
  }

  export interface AmoebaMetricCard {
    metric_key: string;
    category: string;
    sort: number;
    name_zh: string;
    name_en: string;
    unit: string;
    format: string;
    color: string;
    note_zh: string;
    note_en: string;
    formula: string;
    dims: Partial<Record<AmoebaDim, number | null>>;
    // Day-over-day change, monthly budget attainment and year-over-year change.
    comparisons?: Partial<Record<AmoebaDim, number | null>>;
    delta_pct: number | null;
    delta_kind: "mom" | "yoy" | "previous_period" | null;
    budget_value: number | null;
    budget_pct: number | null;
    budgets?: Partial<Record<"m" | "y", number | null>>;
    previous_year?: number | null;
    spark: Array<{ date: string; value: number | null }>;
  }

  export interface AmoebaOverview {
    unit_values?: Record<number, Partial<Record<string, number>>>;
    asof: string | null;
    dim: AmoebaDim;
    period_days: number;
    groups: Array<{ category: string; metric_keys: string[] }>;
    metrics: Record<string, AmoebaMetricCard>;
    comparison?: {
      metric_keys: string[];
      rows: Array<{
        department_id: number;
        name: string;
        values: Partial<Record<string, number | null>>;
      }>;
    };
  }

  export interface AmoebaMetricDetail {
    metric: AmoebaMetricCard;
    trend: Array<{ date: string; value: number | null }>;
    ranking: Array<{ department_id: number; name: string; value: number }>;
  }

  export type AmoebaInsightLevel = "risk" | "warn" | "opp" | "info";

  export interface AmoebaInsight {
    level: AmoebaInsightLevel;
    title: string;
    evidence: string;
    action: string;
    source: "rule" | "llm";
  }

  export interface AmoebaNarrative {
    lead: string;
    items: AmoebaInsight[];
  }

  export interface AmoebaLeafRow {
    department_id: number;
    name: string;
    value: number;
    delta_pct: number | null;
    share: number | null;
  }

  export interface AmoebaSharedBoard {
    id: string;
    filename: string;
    created_at: number;
    can_withdraw: boolean;
    visibility: "all" | "groups" | "owner";
    group_ids: string[];
  }

  export type BoardQuery<T> = {
    data: T | null;
    loading: boolean;
    error: Error | null;
    reload: () => void;
  };

  export type BoardScope = { dept?: number | null; dim: AmoebaDim; asof?: string; rangeStart?: string };

  export function BuiltinBoard(): ReactElement;
  export function BoardPeriodPicker(): ReactElement;
  export function useBoardPeriod(): { dim: AmoebaDim; asof: string; start: string; rangeStart?: string; setDim: (dim: AmoebaDim) => void };
  export function useBoardTree(): BoardQuery<AmoebaTree>;
  export function useBusinessHierarchy(): BoardQuery<AmoebaBusinessUnit[]>;
  export function useEmployeeRanking(dept: number | null, period: string): BoardQuery<Array<{name: string; department_id: number; amount: number}> | null>;
  export function useBoardOverview(
    options: BoardScope & { includeComparison?: boolean; includeUnitValues?: boolean },
  ): BoardQuery<AmoebaOverview>;
  export function useMetricDetail(
    key: string,
    options: BoardScope,
  ): BoardQuery<AmoebaMetricDetail>;
  export function useBoardSummary(
    options: BoardScope,
  ): BoardQuery<AmoebaNarrative>;
  export function useBoardLeaves(
    options: BoardScope & { metric: string },
  ): BoardQuery<{ rows: AmoebaLeafRow[] }>;
  export function useSharedBoards(): BoardQuery<AmoebaSharedBoard[]>;
  export function useBoardLocale(): "zh" | "en";

  export function formatMetricValue(
    value: number | null | undefined,
    format: string,
    unit: string,
    locale?: string,
  ): string;
  export function formatDelta(deltaPct: number | null | undefined): string;
  export function formatBudgetPct(budgetPct: number | null | undefined): string;

  /**
   * Fill metrics the data source cannot serve yet with invented example
   * figures. Cards the source already reports stay untouched. Display only:
   * mark filled cards with `isDemoCard` so readers can tell them apart.
   */
  export function withDemoFill(overview: AmoebaOverview): AmoebaOverview;
  export function isDemoCard(
    card?: Pick<AmoebaMetricCard, "metric_key"> | null,
  ): boolean;

  export type Tone = "orange" | "blue" | "teal" | "gold" | "rose" | "violet";

  export interface Part {
    key: string;
    label: string;
    value: number;
    tone?: Tone;
  }

  export function toneOf(metricKey: string): Tone | undefined;
  export function toneStyle(tone: Tone | undefined): CSSProperties;
  export function SectionIcon(props: {
    category: string;
    size?: number;
  }): ReactElement;
  export function MetricIcon(props: {
    card: Pick<AmoebaMetricCard, "metric_key" | "category">;
    size?: number;
    badge?: boolean;
  }): ReactElement;
  export function SegmentedBar(props: {
    title?: string;
    parts: Part[];
    format: string;
    unit?: string;
    locale: string;
    thin?: boolean;
  }): ReactElement | null;
  export function MeterList(props: {
    reportedTotal?: number | null;
    title: string;
    parts: Part[];
    format: string;
    locale: string;
  }): ReactElement | null;
  export function BudgetRing(props: {
    pct: number;
    label: string;
  }): ReactElement;
  export function TrendExplorer(props: {
    selectedKey?: string;
    onSelect?: (key: string) => void;
    cards: AmoebaMetricCard[];
    locale: string;
    nameOf: (card: AmoebaMetricCard) => string;
  }): ReactElement | null;
  export function PumpjackLoader(props: { empty?: boolean }): ReactElement;
  export function QuickRead(props: {overview: AmoebaOverview; locale: string}): ReactElement;
  export function ReportMetricGroup(props: {overview: AmoebaOverview; category: string; keys: string[]; locale: string; selectedKey?: string; hint?: string; onOpen: (key: string) => void}): ReactElement | null;
  export function SummarySection(props: {narrative: AmoebaNarrative}): ReactElement | null;
  export function UnitComparison(props: {overview: AmoebaOverview; locale: string; onDrill: (id: number, name: string) => void}): ReactElement;
  export function OrganizationPicker(props: { departments: AmoebaDepartmentNode[]; value: number | null; onSelect: (id: number | null) => void }): ReactElement;
  export function MetricDrawer(props: {metricKey: string | null; dept: number | null; dim: AmoebaDim; locale: string; onClose: () => void; overviewCard?: AmoebaMetricCard; asof?: string; rangeStart?: string; onDimChange?: (dim: AmoebaDim) => void; onSelectUnit?: (id: number) => void; peerGroup?: {id: number; name: string}}): ReactElement;
  export function SharedBoardView(props: { board: AmoebaSharedBoard }): ReactElement;
  export function SharedBoardList(props: {
    boards: AmoebaSharedBoard[];
  }): ReactElement;
}
