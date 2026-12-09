export type ContentFilter = "date" | "site" | "department";

export interface ContentBinding {
  id: string;
  dimension: ContentFilter;
  period?: "selected" | "monthToDate";
  filters?: Partial<Record<ContentFilter, string>>;
}

export interface TabContentComponent {
  id: string;
  title: string;
  kind:
    | "legacy"
    | "businessReport"
    | "kpis"
    | "table"
    | "trend"
    | "bars"
    | "calendar"
    | "ranking"
    | "comparison"
    | "cards"
    | "notice"
    | "summary";
  width: "full" | "half";
  metrics?: string[];
  legacyBlock?: string;
  reportSection?: string;
  binding?: ContentBinding;
  emit?: Partial<Record<ContentFilter, string>>;
  text?: string;
}

export interface TabContentChapter {
  id: string;
  title: string;
  components: TabContentComponent[];
}
