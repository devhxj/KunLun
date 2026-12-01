import { request } from "../request";

export interface Department {
  department_id: number;
  parent_id: number | null;
  name: string;
  data_level: DepartmentDataLevel | null;
  is_jiaguan: boolean;
}

export const departmentDataLevels = [
  "province",
  "branch",
  "area",
  "station",
  "terminal",
] as const;
export type DepartmentDataLevel = (typeof departmentDataLevels)[number];

export interface DepartmentMove {
  source_parent_id: number | null;
  parent_id: number | null;
  target_id: number;
  position: "before" | "after" | "inside";
}

export interface DepartmentAccount {
  id: number;
  username: string;
  display_name: string | null;
  disabled: boolean;
  assigned: boolean;
}

export interface DepartmentDetails {
  full_name?: string | null;
  enabled?: boolean;
  effective_date?: string | null;
  code_path?: string | null;
  province_company_code?: string | null;
  province_company_name?: string | null;
  city_company_code?: string | null;
  city_company_name?: string | null;
  area_code?: string | null;
  area_name?: string | null;
  site_code?: string | null;
  site_name?: string | null;
  source_station_record_id?: string | null;
  source_station_id?: string | null;
  source_station_updated_at?: string | null;
  hos_code?: string | null;
  erp_code?: string | null;
  site_type?: string | null;
  operating_status?: string | null;
  source_site_status?: string | null;
  virtual_site?: boolean | null;
  business_type_code?: string | null;
  management_type_code?: string | null;
  service_items?: string | null;
  administrative_region?: string | null;
  address?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
}

export interface DepartmentProfileInput {
  name: string;
  sort_order: number | null;
  data_level: DepartmentDataLevel | null;
  details: DepartmentDetails;
}

export interface DepartmentProfile extends Department, DepartmentProfileInput {
  id_path: string;
  name_path: string;
  updated_at: string | null;
}

const path = "/departments";

export const departmentsApi = {
  move: (id: number, move: DepartmentMove) =>
    request<void>(`${path}/${id}/position`, {
      method: "PATCH",
      body: JSON.stringify(move),
    }),
  accounts: (id: number) =>
    request<DepartmentAccount[]>(`${path}/${id}/accounts`),
  addAccount: (id: number, userId: number) =>
    request<void>(`${path}/${id}/accounts/${userId}`, { method: "PUT" }),
  removeAccount: (id: number, userId: number) =>
    request<void>(`${path}/${id}/accounts/${userId}`, { method: "DELETE" }),
  list: () => request<Department[]>(path),
  setDataLevel: (id: number, level: DepartmentDataLevel | null) =>
    request<void>(`${path}/${encodeURIComponent(id)}/data-level`, {
      method: "PATCH",
      body: JSON.stringify({ data_level: level }),
    }),
  setJiaguan: (id: number, isJiaguan: boolean) =>
    request<void>(`${path}/${id}/jiaguan`, {
      method: "PATCH",
      body: JSON.stringify({ is_jiaguan: isJiaguan }),
    }),
  create: (name: string, parentId: number | null) =>
    request<Department>(path, {
      method: "POST",
      body: JSON.stringify({ name, parent_id: parentId }),
    }),
  rename: (id: number, name: string) =>
    request<Department>(`${path}/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  remove: (id: number) =>
    request<void>(`${path}/${encodeURIComponent(id)}`, { method: "DELETE" }),
  profile: (id: number) =>
    request<DepartmentProfile>(`${path}/${encodeURIComponent(id)}/profile`),
  saveProfile: (id: number, values: DepartmentProfileInput) =>
    request<DepartmentProfile>(`${path}/${encodeURIComponent(id)}/profile`, {
      method: "PUT",
      body: JSON.stringify(values),
    }),
};
