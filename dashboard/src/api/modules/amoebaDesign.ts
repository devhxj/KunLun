import { request, requestBlob } from "../request";
import type { TabContentChapter } from "../../pages/Amoeba/versions/tabContentTypes";

export type TabTemplate =
  | "core"
  | "oil"
  | "nonoil"
  | "energy"
  | "finance"
  | "pay"
  | "custom";
export interface FrameConfig {
  title: string;
  accent: string;
  density: "comfortable" | "compact";
  headerStyle?: "plain" | "tinted";
}
export interface TabConfig {
  schemaVersion?: 1;
  chapters?: TabContentChapter[];
  topNavChapterIds?: string[];
  template: TabTemplate;
  heading: string;
  metrics: string[];
  blocks: string[];
  chartStyle?: "table" | "bars";
  sections?: MetricSection[];
}
export interface MetricSection {
  title: string;
  kind: "kpis" | "table" | "trend" | "bars";
  metrics: string[];
  width?: "full" | "half";
}
export type DesignConfig = FrameConfig | TabConfig;
export type DesignAccess = "edit" | "view";
export type DesignViewScope = "all" | "selected";

export interface DesignTab {
  id: string;
  name: string;
  icon?: string | null;
  enabled: boolean;
  can_edit: boolean;
  can_view: boolean;
  view_scope: DesignViewScope;
  active_version_id: string | null;
  active_revision?: number;
  publication_generation?: number;
  config: TabConfig | null;
}
export interface DesignManifest {
  authorization_scope?: string;
  frame: FrameConfig;
  frame_version_id: string;
  can_design_frame: boolean;
  can_manage_tabs: boolean;
  tabs: DesignTab[];
}
export interface DesignGrants {
  role_ids: string[];
  user_ids: number[];
  department_ids: number[];
}
export interface DesignCatalog {
  tabs: (DesignTab & {
    can_delete: boolean;
    grants: DesignGrants;
    view_grants: DesignGrants;
  })[];
  roles: { id: string; name: string }[];
  users: {
    id: number;
    name: string;
    role_id: string;
    can_view: boolean;
    department_ids: number[];
  }[];
  departments: { id: number; name: string; parent_id: number | null }[];
}
export interface DesignVersion {
  published: boolean;
  revision?: number;
  base_generation?: number | null;
  id: string;
  target: string;
  name: string;
  config: DesignConfig;
  base_version_id: string | null;
  base_active_id?: string | null;
  created_at: number;
  created_by: number | null;
}
export interface DesignHistory {
  active_id: string | null;
  publication_generation?: number;
  versions: DesignVersion[];
}
const root = "/amoeba/design";
const targetPath = (target: string) =>
  `${root}/targets/${encodeURIComponent(target)}`;
function json(method: string, body: unknown) {
  return { method, body: JSON.stringify(body) };
}
export const amoebaDesignApi = {
  manifest: (signal?: AbortSignal) =>
    request<DesignManifest>(`${root}/manifest`, { signal }),
  catalog: () => request<DesignCatalog>(`${root}/catalog`),
  createTab: (name: string, icon?: string) =>
    request<{ id: string }>(`${root}/tabs`, json("POST", { name, icon })),
  deleteTab: (id: string) =>
    request<void>(`${root}/tabs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  updateTab: (
    id: string,
    patch: {
      name?: string;
      icon?: string;
      enabled?: boolean;
      view_scope?: DesignViewScope;
    },
  ) =>
    request<void>(
      `${root}/tabs/${encodeURIComponent(id)}`,
      json("PATCH", patch),
    ),
  reorder: (ids: string[], expected_ids: string[]) =>
    request<void>(`${root}/order`, json("PUT", { ids, expected_ids })),
  setGrants: (
    id: string,
    grants: DesignGrants,
    expected: DesignGrants,
    access: DesignAccess,
  ) =>
    request<void>(
      `${root}/tabs/${encodeURIComponent(id)}/grants`,
      json("PUT", { ...grants, expected, access }),
    ),
  readStatic: (id: string, signal?: AbortSignal) =>
    requestBlob(`${root}/static-boards/${encodeURIComponent(id)}/content`, {
      signal,
    }),
  history: (target: string) =>
    request<DesignHistory>(`${targetPath(target)}/versions`),
  version: (target: string, versionId: string) =>
    request<DesignVersion>(
      `${targetPath(target)}/versions/${encodeURIComponent(versionId)}`,
    ),
  changedVersion: (
    target: string,
    versionId: string,
    revision: number,
    signal: AbortSignal,
  ) =>
    request<DesignVersion | undefined>(
      `${targetPath(target)}/versions/${encodeURIComponent(
        versionId,
      )}?after_revision=${revision}`,
      { signal },
    ),
  editFrame: (
    versionId: string,
    expected_revision: number,
    operation_id: string,
    changes: Partial<FrameConfig>,
  ) =>
    request<DesignVersion>(
      `${targetPath("frame")}/versions/${encodeURIComponent(versionId)}/edits`,
      json("POST", {
        expected_revision,
        operation_id,
        operations: [{ op: "setFrame", changes }],
      }),
    ),
  save: (
    target: string,
    name: string,
    config: DesignConfig,
    base_version_id: string | null,
    expected_generation?: number,
  ) =>
    request<DesignVersion>(
      `${targetPath(target)}/versions`,
      json("POST", { name, config, base_version_id, expected_generation }),
    ),
  publish: (
    target: string,
    version_id: string,
    expected_active_id: string | null,
    rollback = false,
    expected_config?: DesignConfig,
    guard?: {
      expected_revision: number;
      expected_generation: number;
      operation_id: string;
    },
  ) =>
    request<DesignVersion>(
      `${targetPath(target)}/publish`,
      json("PUT", {
        version_id,
        expected_active_id,
        rollback,
        expected_config,
        ...guard,
      }),
    ),
  expert: (target: string) =>
    request<{ agent_id: string }>(`${targetPath(target)}/expert`, {
      method: "POST",
    }),
  submitExpertDraft: (
    agent_id: string,
    path: string,
    update?: { draft_id: string; expected_config: DesignConfig },
  ) =>
    request<DesignVersion>(
      `${root}/expert-drafts`,
      json("POST", { agent_id, path, ...update }),
    ),
};
