import type { AmoebaDim, AmoebaOverview } from "../../../api/modules/amoeba";
import { isDemoCard } from "../demoFill";
import type { BusinessReportMetric } from "./businessReportTypes";

export interface BusinessMetricReading {
  value: number | null | undefined;
  source: "actual" | "missing" | "example";
  key?: string;
}

export function readBusinessMetric(
  metric: BusinessReportMetric,
  data: AmoebaOverview,
  dim: AmoebaDim,
): BusinessMetricReading {
  const card = metric.key ? data.metrics[metric.key] : undefined;
  const supported =
    metric.key &&
    (data.supported_metric_keys?.includes(metric.key) ??
      (card && !isDemoCard(card)));
  if (metric.field === "monthBudget" || metric.field === "monthAttainment") {
    const budget = card?.budgets?.m;
    if (card && budget != null) {
      const value =
        metric.field === "monthBudget" ? budget : card.comparisons?.m;
      if (metric.field === "monthBudget" || !isDemoCard(card)) {
        return {
          value,
          source: value == null ? "missing" : "actual",
          key: card.metric_key,
        };
      }
    }
  } else {
    const value = card?.dims[metric.field === "day" ? "d" : dim];
    if (card && value != null && !isDemoCard(card))
      return { value, source: "actual", key: card.metric_key };
    if (supported) return { value: null, source: "missing" };
  }
  return {
    value: metric.sample,
    source: metric.sample == null ? "missing" : "example",
  };
}
