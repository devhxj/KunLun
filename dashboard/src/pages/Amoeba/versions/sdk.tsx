import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  amoebaApi,
  type AmoebaDim,
  type AmoebaMetricSource,
} from "../../../api/modules/amoeba";
import { amoebaDesignApi } from "../../../api/modules/amoebaDesign";

export function readDesignStaticBoard(id: string, signal?: AbortSignal) {
  return amoebaDesignApi.readStatic(id, signal);
}

export type {
  AmoebaBusinessUnit,
  AmoebaDepartmentNode,
  AmoebaDim,
  AmoebaInsight,
  AmoebaInsightLevel,
  AmoebaLeafRow,
  AmoebaMetricCard,
  AmoebaMetricDetail,
  AmoebaNarrative,
  AmoebaOverview,
  AmoebaSharedBoard,
  AmoebaTree,
} from "../../../api/modules/amoeba";
export {
  BudgetRing,
  MeterList,
  MetricIcon,
  SectionIcon,
  SegmentedBar,
  TrendExplorer,
  toneOf,
  toneStyle,
  type Part,
  type Tone,
} from "../boardVisuals";
export {
  formatBudgetPct,
  formatDelta,
  formatMetricValue,
} from "../formatMetricValue";
export { isDemoCard, withDemoFill } from "../demoFill";
export { default as PumpjackLoader } from "../PumpjackLoader";
export { default as SharedBoardView } from "../../../components/StaticBoard/SharedBoardPreview";
export { BoardPeriodPicker, useBoardPeriod } from "../BoardPeriod";
export { default as OrganizationPicker } from "../OrganizationPicker";
export { default as MetricDrawer } from "../MetricDrawer";

export interface BoardScope {
  asof?: string;
  rangeStart?: string;
  dept?: number | null;
  dim: AmoebaDim;
}

export interface BoardQuery<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  reload: () => void;
}

function useBoardQuery<T>(
  query: () => Promise<T>,
  keepPreviousData = false,
  enabled = true,
): BoardQuery<T> {
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((previous) => previous + 1), []);
  const [result, setResult] = useState<{
    query: () => Promise<T>;
    revision: number;
    data: T | null;
    error: Error | null;
  }>();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void (async () => {
      try {
        const data = await query();
        if (current) setResult({ query, revision, data, error: null });
      } catch (error) {
        if (current) {
          setResult({
            query,
            revision,
            data: null,
            error: error instanceof Error ? error : new Error(String(error)),
          });
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [query, revision, enabled]);

  if (!enabled) return { data: null, loading: false, error: null, reload };
  if (result?.query !== query || result.revision !== revision) {
    return {
      data: keepPreviousData && result?.query === query ? result.data : null,
      loading: true,
      error: null,
      reload,
    };
  }
  return { data: result.data, loading: false, error: result.error, reload };
}

export function useBoardTree() {
  return useBoardQuery(amoebaApi.tree);
}

export function useBusinessHierarchy() {
  return useBoardQuery(amoebaApi.hierarchy);
}

export function useEmployeeRanking(dept: number | null, period: string) {
  return useBoardQuery(
    useCallback(
      () =>
        period ? amoebaApi.employeeRanking(dept, period) : Promise.resolve([]),
      [dept, period],
    ),
  );
}

export function useBoardOverview({
  enabled = true,
  source,
  dept,
  dim,
  asof,
  rangeStart,
  includeComparison = false,
  includeUnitValues,
}: BoardScope & {
  enabled?: boolean;
  source?: AmoebaMetricSource;
  includeComparison?: boolean;
  includeUnitValues?: boolean;
}) {
  return useBoardQuery(
    useCallback(
      () =>
        amoebaApi.overview({
          source,
          dept,
          dim,
          asof,
          rangeStart,
          includeComparison,
          includeUnitValues,
        }),
      [
        source,
        dept,
        dim,
        asof,
        rangeStart,
        includeComparison,
        includeUnitValues,
      ],
    ),
    false,
    enabled,
  );
}

export function useMetricDetail(
  key: string,
  { dept, dim, asof, rangeStart }: BoardScope,
) {
  return useBoardQuery(
    useCallback(
      () => amoebaApi.metricDetail(key, { dept, dim, asof, rangeStart }),
      [key, dept, dim, asof, rangeStart],
    ),
  );
}

export function useBoardSummary({ dept, dim, asof, rangeStart }: BoardScope) {
  return useBoardQuery(
    useCallback(
      () => amoebaApi.summary({ dept, dim, asof, rangeStart }),
      [dept, dim, asof, rangeStart],
    ),
  );
}

export function useBoardLeaves({
  metric,
  dept,
  dim,
  asof,
  rangeStart,
}: BoardScope & { metric: string }) {
  return useBoardQuery(
    useCallback(
      () => amoebaApi.leaves({ metric, dept, dim, asof, rangeStart }),
      [metric, dept, dim, asof, rangeStart],
    ),
  );
}

export function useSharedBoards(keepPreviousData = false) {
  return useBoardQuery(
    useCallback(() => amoebaApi.sharedBoards(), []),
    keepPreviousData,
  );
}

export function useBoardLocale(): "zh" | "en" {
  const { i18n } = useTranslation();
  return (i18n.resolvedLanguage ?? i18n.language)
    ?.toLowerCase()
    .startsWith("zh")
    ? "zh"
    : "en";
}
