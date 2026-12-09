import { request, requestBlob, requestUpload } from "../request";
import type { ResourceVisibilityMode } from "./userGroups";

export type AmoebaDim = "d" | "m" | "y" | "range";
export type AmoebaMetricSource = "mcp" | "business";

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
  supported_metric_keys?: string[];
  latest_reported_date?: string | null;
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

export interface AmoebaSourceConfig {
  enabled: boolean;
  url: string;
  token_set: boolean;
  configured: boolean;
}

export interface AmoebaMetricAdmin {
  metric_key: string;
  name_zh: string;
  name_en: string;
  unit: string;
  category: string;
  formula: string;
  note_zh: string;
  note_en: string;
  format: string;
  color: string;
  sort: number;
  enabled: boolean;
  builtin: boolean;
}

const path = "/amoeba";
export const MAX_SHARED_BOARD_NAME_LENGTH = 180;

export interface AmoebaSharedBoard {
  id: string;
  filename: string;
  name: string;
  created_at: number;
  can_withdraw: boolean;
  visibility: ResourceVisibilityMode | "targeted";
  group_ids: string[];
  role_ids: string[];
  department_ids: number[];
}

type SharedBoardPayload = Omit<AmoebaSharedBoard, "name"> & { name?: string };

function sharedBoardWithName(board: SharedBoardPayload): AmoebaSharedBoard {
  return { ...board, name: board.name ?? board.filename };
}

export type AmoebaBoardAudience = Pick<
  AmoebaSharedBoard,
  "visibility" | "group_ids" | "role_ids" | "department_ids"
>;

export interface AmoebaBoardAudienceOptions {
  roles: Array<{ id: string; name: string }>;
  departments: AmoebaDepartmentNode[];
}

function qs(
  params: Record<string, string | number | undefined | null>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const amoebaApi = {
  sharedBoards: (mine = false) =>
    request<SharedBoardPayload[]>(
      `${path}/shared-boards${mine ? "?mine=1" : ""}`,
    ).then((boards) => boards.map(sharedBoardWithName)),
  boardGroups: () =>
    request<Array<{ id: string; name: string }>>(
      `${path}/shared-boards/groups`,
    ),
  boardAudienceOptions: (signal: AbortSignal) =>
    request<AmoebaBoardAudienceOptions>(
      `${path}/shared-boards/audience-options`,
      { signal },
    ),
  readSharedBoard: (id: string, signal?: AbortSignal) =>
    requestBlob(`${path}/shared-boards/${encodeURIComponent(id)}`, { signal }),
  shareBoard: (
    file: Blob,
    filename: string,
    audience: AmoebaBoardAudience,
    name: string,
  ) => {
    const form = new FormData();
    form.append("file", file, filename);
    form.append("name", name);
    form.append("visibility", audience.visibility);
    audience.group_ids.forEach((id) => form.append("group_ids", id));
    audience.role_ids.forEach((id) => form.append("role_ids", id));
    audience.department_ids.forEach((id) =>
      form.append("department_ids", String(id)),
    );
    return requestUpload<SharedBoardPayload>(
      `${path}/shared-boards`,
      form,
    ).then(sharedBoardWithName);
  },
  replaceBoard: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return requestUpload<SharedBoardPayload>(
      `${path}/shared-boards/${encodeURIComponent(id)}/file`,
      form,
      { method: "PUT" },
    ).then(sharedBoardWithName);
  },
  renameBoard: (id: string, name: string) =>
    request<AmoebaSharedBoard>(
      `${path}/shared-boards/${encodeURIComponent(id)}/name`,
      { method: "PUT", body: JSON.stringify({ name }) },
    ),
  updateBoardAudience: (id: string, audience: AmoebaBoardAudience) =>
    request<SharedBoardPayload>(
      `${path}/shared-boards/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(audience),
      },
    ).then(sharedBoardWithName),
  deleteBoard: (id: string) =>
    request<void>(`${path}/shared-boards/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  tree: () => request<AmoebaTree>(`${path}/tree`),
  employeeRanking: (dept: number | null, period: string) =>
    request<Array<{
      name: string;
      department_id: number;
      amount: number;
    }> | null>(`${path}/employee-ranking${qs({ dept, period })}`),
  hierarchy: () => request<AmoebaBusinessUnit[]>(`${path}/hierarchy`),
  overview: (opts: {
    source?: AmoebaMetricSource;
    dept?: number | null;
    dim: AmoebaDim;
    asof?: string;
    rangeStart?: string;
    includeComparison?: boolean;
    includeUnitValues?: boolean;
  }) =>
    request<AmoebaOverview>(
      `${path}/overview${qs({
        source: opts.source,
        dept: opts.dept,
        dim: opts.dim,
        asof: opts.asof,
        range_start: opts.rangeStart,
        include_comparison: opts.includeComparison ? 1 : undefined,
        include_unit_values: opts.includeUnitValues ? 1 : undefined,
      })}`,
    ),
  metricDetail: (
    metricKey: string,
    opts: {
      source?: AmoebaMetricSource;
      dept?: number | null;
      dim: AmoebaDim;
      asof?: string;
      rangeStart?: string;
    },
  ) =>
    request<AmoebaMetricDetail>(
      `${path}/metrics/${encodeURIComponent(metricKey)}${qs({
        source: opts.source,
        dept: opts.dept,
        dim: opts.dim,
        asof: opts.asof,
        range_start: opts.rangeStart,
      })}`,
    ),
  summary: (opts: {
    dept?: number | null;
    dim: AmoebaDim;
    asof?: string;
    rangeStart?: string;
  }) =>
    request<AmoebaNarrative>(
      `${path}/summary${qs({
        dept: opts.dept,
        dim: opts.dim,
        asof: opts.asof,
        range_start: opts.rangeStart,
      })}`,
    ),
  leaves: (opts: {
    source?: AmoebaMetricSource;
    metric: string;
    dept?: number | null;
    dim: AmoebaDim;
    asof?: string;
    rangeStart?: string;
  }) =>
    request<{ rows: AmoebaLeafRow[] }>(
      `${path}/leaves${qs({
        source: opts.source,
        metric: opts.metric,
        dept: opts.dept,
        dim: opts.dim,
        asof: opts.asof,
        range_start: opts.rangeStart,
      })}`,
    ),
  getSource: () => request<AmoebaSourceConfig>(`${path}/source`),
  saveSource: (body: Partial<AmoebaSourceConfig> & { token?: string }) =>
    request<AmoebaSourceConfig>(`${path}/source`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  testSource: (body: { url?: string | null; token?: string | null }) =>
    request<{
      ok: boolean;
      tools?: string[];
      missing?: string[];
      error?: string;
    }>(`${path}/source/test`, { method: "POST", body: JSON.stringify(body) }),
  listMetrics: () =>
    request<{ metrics: AmoebaMetricAdmin[] }>(`${path}/metrics`),
  createMetric: (body: Partial<AmoebaMetricAdmin>) =>
    request<{ metric_key: string }>(`${path}/metrics`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchMetric: (metricKey: string, body: Partial<AmoebaMetricAdmin>) =>
    request<{ metric_key: string }>(
      `${path}/metrics/${encodeURIComponent(metricKey)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),
  deleteMetric: (metricKey: string) =>
    request<{ metric_key: string; deleted?: boolean; disabled?: boolean }>(
      `${path}/metrics/${encodeURIComponent(metricKey)}`,
      { method: "DELETE" },
    ),
  getBindings: (userId: number) =>
    request<{ user_id: number; department_ids: number[] }>(
      `${path}/bindings${qs({ user_id: userId })}`,
    ),
  saveBindings: (userId: number, departmentIds: number[]) =>
    request<{ user_id: number; department_ids: number[] }>(`${path}/bindings`, {
      method: "PUT",
      body: JSON.stringify({ user_id: userId, department_ids: departmentIds }),
    }),
};
