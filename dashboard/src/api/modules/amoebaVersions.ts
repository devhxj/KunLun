import { request } from "../request";

export const BOARD_SOURCE_MAX_BYTES = 2 * 1024 * 1024;

export interface BoardVersionMeta {
  id: string;
  name: string;
  note: string;
  sdk_version: number;
  source_sha256: string;
  created_at: number;
  created_by: number | null;
  archived: boolean;
}

export interface BoardVersion extends BoardVersionMeta {
  source: string;
}

interface ActiveBoard {
  version: BoardVersion | null;
}

interface BoardVersions {
  versions: BoardVersionMeta[];
  active_id: string | null;
}

const path = "/amoeba/board-versions";

export const amoebaVersionsApi = {
  active: () => request<ActiveBoard>(`${path}/active`),
  list: () => request<BoardVersions>(path),
  ensureMaintenanceExpert: (start = true) =>
    request<{ agent_id: string }>(
      `${path}/maintenance-expert${start ? "" : "?start=false"}`,
      {
        method: "POST",
      },
    ),
  get: (id: string) =>
    request<BoardVersion>(`${path}/${encodeURIComponent(id)}`),
  create: (
    body: Pick<BoardVersion, "name" | "note" | "source" | "sdk_version">,
  ) =>
    request<BoardVersion>(path, { method: "POST", body: JSON.stringify(body) }),
  publish: (id: string | null) =>
    request<ActiveBoard>(`${path}/active`, {
      method: "PUT",
      body: JSON.stringify({ version_id: id }),
    }),
  update: (
    id: string,
    patch: Partial<Pick<BoardVersionMeta, "name" | "note" | "archived">>,
  ) =>
    request<BoardVersionMeta>(`${path}/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
};
