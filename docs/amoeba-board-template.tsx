import { useState } from "react";
import {
  formatMetricValue,
  MetricIcon,
  PumpjackLoader,
  useBoardLocale,
  useBoardOverview,
  useBoardTree,
  type AmoebaDim,
} from "@kunlun/board";

export const meta = { name: "三级看板模板", sdk: 1 };

export default function Board() {
  const [dept, setDept] = useState<number | null>(null);
  const [dim, setDim] = useState<AmoebaDim>("d");
  const locale = useBoardLocale();
  const zh = locale === "zh";
  const tree = useBoardTree();
  const overview = useBoardOverview({ dept, dim });

  return (
    <section style={{ padding: 24, color: "var(--board-ink)" }}>
      <h1>{zh ? "三级看板" : "Amoeba dashboard"}</h1>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
        <label>
          {zh ? "部门 " : "Department "}
          <select
            value={dept ?? ""}
            onChange={(event) =>
              setDept(event.target.value ? Number(event.target.value) : null)
            }
          >
            <option value="">{zh ? "默认范围" : "Default scope"}</option>
            {tree.data?.departments.map((node) => (
              <option key={node.department_id} value={node.department_id}>
                {node.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {zh ? "周期 " : "Period "}
          <select
            value={dim}
            onChange={(event) => setDim(event.target.value as AmoebaDim)}
          >
            <option value="d">{zh ? "日" : "Day"}</option>
            <option value="m">{zh ? "月" : "Month"}</option>
            <option value="y">{zh ? "年" : "Year"}</option>
          </select>
        </label>
      </div>
      {tree.error && (
        <p role="alert">
          {zh ? "部门列表加载失败。 " : "Could not load departments. "}
          <button onClick={tree.reload}>{zh ? "重试" : "Retry"}</button>
        </p>
      )}
      {overview.loading && <PumpjackLoader />}
      {overview.error && (
        <p role="alert">
          {zh ? "指标加载失败。 " : "Could not load metrics. "}
          <button onClick={overview.reload}>{zh ? "重试" : "Retry"}</button>
        </p>
      )}
      {overview.data && (
        <>
          {overview.data.asof && <p>{overview.data.asof}</p>}
          {Object.keys(overview.data.metrics).length === 0 ? (
            <p>{zh ? "暂无指标" : "No metrics available"}</p>
          ) : (
            <ul>
              {Object.values(overview.data.metrics).map((card) => (
                <li key={card.metric_key}>
                  <MetricIcon card={card} /> {zh ? card.name_zh : card.name_en}{" "}
                  <strong>
                    {formatMetricValue(
                      card.dims[dim],
                      card.format,
                      card.unit,
                      locale,
                    )}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
