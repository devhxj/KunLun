import { request } from "../request";

export interface BindingQuery {
  mode: "draft" | "published" | "history";
  revision: number;
  department_id: number | null;
  date_from: string;
  date_to: string;
  filters?: { date?: string; site?: number; department?: number };
}

export interface BindingResult {
  status: "ready" | "partial" | "empty" | "unavailable";
  reason: string | null;
  date_from: string;
  date_to: string;
  as_of: string;
  component_id: string;
  dimension: "date" | "site" | "department";
  rows: {
    date: string | null;
    department_id: number | null;
    name: string | null;
    values: Record<string, number>;
  }[];
  metrics: Record<
    string,
    { name: string; unit: string; aggregation: string; definition: string }
  >;
  reporting_sites: number;
  expected_sites: number;
}

export function queryDesignBinding(
  target: string,
  versionId: string,
  bindingId: string,
  body: BindingQuery,
  signal?: AbortSignal,
) {
  const tail = [target, "versions", versionId, "bindings", bindingId, "query"]
    .map(encodeURIComponent)
    .join("/");
  return request<BindingResult>("/amoeba/design/targets/" + tail, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}
