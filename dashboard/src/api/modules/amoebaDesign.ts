import { request, requestBlob } from "../request";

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
  template: TabTemplate;
  heading: string;
  metrics: string[];
  blocks: string[];
  chartStyle?: "table" | "bars";
}
export type DesignConfig = FrameConfig | TabConfig;
export type DesignAccess = "edit" | "view";
export type DesignViewScope = "all" | "selected";

export interface DesignTab {
  id: string;
  name: string;
  enabled: boolean;
  can_edit: boolean;
  can_view: boolean;
  view_scope: DesignViewScope;
  active_version_id: string | null;
  config: TabConfig | null;
}
export interface DesignManifest {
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
  tabs: (DesignTab & { grants: DesignGrants; view_grants: DesignGrants })[];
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
  id: string;
  target: string;
  name: string;
  config: DesignConfig;
  base_version_id: string | null;
  created_at: number;
  created_by: number | null;
}
export interface DesignHistory {
  active_id: string | null;
  versions: DesignVersion[];
}
const root = "/amoeba/design";
const targetPath = (target: string) =>
  `${root}/targets/${encodeURIComponent(target)}`;
function json(method: string, body: unknown) {
  return { method, body: JSON.stringify(body) };
}
export const amoebaDesignApi = {
  entry: () => request<{ entry: "legacy" | "design" }>(`${root}/entry`),
  manifest: (signal?: AbortSignal) =>
    request<DesignManifest>(`${root}/manifest`, { signal }),
  catalog: () => request<DesignCatalog>(`${root}/catalog`),
  createTab: (name: string) =>
    request<{ id: string }>(`${root}/tabs`, json("POST", { name })),
  updateTab: (
    id: string,
    patch: { name?: string; enabled?: boolean; view_scope?: DesignViewScope },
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
  save: (
    target: string,
    name: string,
    config: DesignConfig,
    base_version_id: string | null,
  ) =>
    request<DesignVersion>(
      `${targetPath(target)}/versions`,
      json("POST", { name, config, base_version_id }),
    ),
  publish: (
    target: string,
    version_id: string,
    expected_active_id: string | null,
    rollback = false,
    expected_config?: DesignConfig,
  ) =>
    request<DesignVersion>(
      `${targetPath(target)}/publish`,
      json("PUT", {
        version_id,
        expected_active_id,
        rollback,
        expected_config,
      }),
    ),
  expert: (target: string) =>
    request<{ agent_id: string; metrics: Record<string, string> }>(
      `${targetPath(target)}/expert`,
      { method: "POST" },
    ),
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
