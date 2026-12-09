import { useState } from "react";
import type {
  AmoebaBusinessUnit,
  AmoebaDim,
  AmoebaOverview,
} from "../../../api/modules/amoeba";
import { readBusinessMetric } from "./businessReportReading";
import { oilBusinessReport } from "./oilBusinessReport";
import { energyBusinessReport } from "./energyBusinessReport";
import styles from "./BusinessReport.module.less";

const englishUnits: Record<string, string> = {
  元: "CNY",
  万元: "CNY 10,000",
  吨: "t",
  "元/吨": "CNY/t",
  "元/kWh": "CNY/kWh",
  座: "sites",
  把: "guns",
  人: "people",
  家: "accounts",
  笔: "orders",
  次: "times",
  升: "L",
};

export function BusinessReport({
  topic,
  data,
  dim,
  level,
  locale,
  onMetric,
  sectionId,
}: {
  topic: "oil" | "energy";
  data: AmoebaOverview;
  dim: AmoebaDim;
  level: AmoebaBusinessUnit["level"];
  locale: "zh" | "en";
  onMetric: (key: string) => void;
  sectionId?: string;
}) {
  const [localSectionId, setSectionId] = useState("");
  const catalog = topic === "oil" ? oilBusinessReport : energyBusinessReport;
  const sections = catalog
    .map((section) => ({
      ...section,
      metrics: section.metrics.filter(
        (metric) => !metric.levels || metric.levels.includes(level),
      ),
    }))
    .filter((section) => section.metrics.length);
  const section =
    sections.find(({ id }) => id === (sectionId ?? localSectionId)) ??
    sections[0];
  if (!section || !data.asof) return null;
  const zh = locale === "zh";
  const lang = zh ? 0 : 1;
  const title =
    topic === "oil"
      ? zh
        ? "油气经营分析"
        : "Fuel operations"
      : zh
      ? "充电经营分析"
      : "Charging operations";
  const statuses = zh
    ? { actual: "实绩", example: "示例", missing: "未上报" }
    : { actual: "Reported", example: "Example", missing: "Not reported" };
  const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  return (
    <section className={styles.report} aria-label={title}>
      {!sectionId && (
        <>
          <h2>{title}</h2>
          <nav
            className={styles.sections}
            aria-label={zh ? "经营专题" : "Report sections"}
          >
            {sections.map(({ id, title }) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === section.id}
                onClick={() => setSectionId(id)}
              >
                {title[lang]}
              </button>
            ))}
          </nav>
        </>
      )}
      <p className={styles.sampleNote}>
        {zh
          ? "实绩随所选机构和期间更新。示例为参考看板的固定样本。"
          : "Reported figures follow the selected organization and period. Examples use a fixed reference sample."}
      </p>
      <table aria-label={section.title[lang]}>
        <thead>
          <tr>
            <th scope="col">{zh ? "指标" : "Metric"}</th>
            <th scope="col">{zh ? "数值" : "Value"}</th>
            <th scope="col">{zh ? "来源" : "Source"}</th>
          </tr>
        </thead>
        <tbody>
          {section.metrics.map((metric) => {
            const result = readBusinessMetric(metric, data, dim);
            const unit = zh
              ? metric.unit
              : metric.unitEn ?? englishUnits[metric.unit] ?? metric.unit;
            return (
              <tr key={metric.label[0]}>
                <th scope="row">
                  {result.source === "actual" && result.key ? (
                    <button type="button" onClick={() => onMetric(result.key!)}>
                      {metric.label[lang]}
                    </button>
                  ) : (
                    metric.label[lang]
                  )}
                  {metric.note && <small>{metric.note[lang]}</small>}
                </th>
                <td>
                  {result.value == null ? (
                    "—"
                  ) : (
                    <>
                      {numbers.format(result.value)} <small>{unit}</small>
                    </>
                  )}
                </td>
                <td>
                  <span data-source={result.source}>
                    {statuses[result.source]}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
