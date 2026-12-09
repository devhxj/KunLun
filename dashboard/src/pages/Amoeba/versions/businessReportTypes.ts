import type { AmoebaBusinessUnit } from "../../../api/modules/amoeba";

type LocalizedLabel = [zh: string, en: string];

export interface BusinessReportMetric {
  label: LocalizedLabel;
  unit: string;
  unitEn?: string;
  key?: string;
  field?: "day" | "monthBudget" | "monthAttainment";
  sample?: number;
  levels?: AmoebaBusinessUnit["level"][];
  note?: LocalizedLabel;
}

export interface BusinessReportSection {
  id: string;
  title: LocalizedLabel;
  metrics: BusinessReportMetric[];
}
