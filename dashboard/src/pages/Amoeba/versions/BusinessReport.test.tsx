import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  amoebaApi,
  type AmoebaBusinessUnit,
  type AmoebaDim,
  type AmoebaMetricCard,
  type AmoebaOverview,
} from "../../../api/modules/amoeba";
import { BoardPeriodProvider } from "../BoardPeriod";
import BoardV3 from "./BoardV3";
import { BusinessReport } from "./BusinessReport";

vi.mock("../../../hooks/useServerTimezone", () => ({
  useResolvedServerTimezone: () => "UTC",
}));

afterEach(() => {
  for (const method of [
    amoebaApi.hierarchy,
    amoebaApi.tree,
    amoebaApi.sharedBoards,
    amoebaApi.overview,
  ]) {
    if (vi.isMockFunction(method)) method.mockRestore();
  }
  vi.useRealTimers();
});

const day = "2026-11-30";

function metric(
  key: string,
  names: [string, string],
  unit: string,
  dims: AmoebaMetricCard["dims"],
): AmoebaMetricCard {
  return {
    metric_key: key,
    name_zh: names[0],
    name_en: names[1],
    unit,
    dims,
    category: "category",
    sort: 1,
    format: "number",
    color: "",
    note_zh: "",
    note_en: "",
    formula: "",
    delta_pct: null,
    delta_kind: null,
    budget_value: null,
    budget_pct: null,
    spark: [],
  };
}

function overview(
  metrics: AmoebaMetricCard[],
  dim: AmoebaDim = "d",
): AmoebaOverview {
  return {
    asof: day,
    dim,
    period_days: dim === "m" ? 30 : 1,
    metrics: Object.fromEntries(metrics.map((card) => [card.metric_key, card])),
    groups: [],
  };
}

function selectSection(name: string) {
  const nav = screen.getByRole("navigation", { name: "经营专题" });
  fireEvent.click(within(nav).getByRole("button", { name }));
  expect(
    within(nav).getByRole("button", { name, pressed: true }),
  ).toBeVisible();
  return within(screen.getByRole("table", { name }));
}

it("distinguishes oil sales at zero, unreported sales and unsupported metrics", () => {
  const data: AmoebaOverview = {
    ...overview([
      metric("gas", ["汽油销量", "Gasoline sales"], "吨", { d: 0, m: 52 }),
      metric("die", ["柴油销量", "Diesel sales"], "吨", { d: null, m: 19 }),
    ]),
    supported_metric_keys: ["gas", "die", "lng"],
  };
  const onMetric = vi.fn();
  render(
    <BusinessReport
      topic="oil"
      data={data}
      dim="d"
      level="branch"
      locale="zh"
      onMetric={onMetric}
    />,
  );

  const sales = selectSection("销售分析");
  const gasoline = within(sales.getByRole("row", { name: /^汽油销量 / }));
  expect(gasoline.getByRole("cell", { name: /^0\s*吨$/ })).toBeVisible();
  expect(gasoline.getByRole("cell", { name: "实绩" })).toBeVisible();
  fireEvent.click(gasoline.getByRole("button", { name: "汽油销量" }));
  expect(onMetric).toHaveBeenCalledExactlyOnceWith("gas");

  for (const label of [/^柴油销量 /, /^LNG销量 /]) {
    const missing = within(sales.getByRole("row", { name: label }));
    expect(missing.getByRole("cell", { name: "—" })).toBeVisible();
    expect(missing.getByRole("cell", { name: "未上报" })).toBeVisible();
    expect(missing.queryByRole("button")).toBeNull();
  }
  const unsupported = within(sales.getByRole("row", { name: /^加气量 / }));
  expect(
    unsupported.getByRole("cell", { name: /^[\d,]+\s*吨$/ }),
  ).toBeVisible();
  expect(unsupported.getByRole("cell", { name: "示例" })).toBeVisible();
  expect(unsupported.queryByRole("button")).toBeNull();

  const customers = selectSection("客户分析");
  const gasolineAccounts = within(
    customers.getByRole("row", { name: /^汽油单位客户数 / }),
  );
  expect(
    gasolineAccounts.getByRole("cell", { name: /^15\s*家$/ }),
  ).toBeVisible();
  expect(gasolineAccounts.getByRole("cell", { name: "示例" })).toBeVisible();
  expect(screen.queryByRole("table", { name: "销售分析" })).toBeNull();
});

it("localizes the oil section, sample provenance and metric labels in English", () => {
  render(
    <BusinessReport
      topic="oil"
      data={overview([])}
      dim="d"
      level="station"
      locale="en"
      onMetric={vi.fn()}
    />,
  );
  const nav = within(
    screen.getByRole("navigation", { name: "Report sections" }),
  );
  fireEvent.click(nav.getByRole("button", { name: "Sales analysis" }));
  const sales = within(screen.getByRole("table", { name: "Sales analysis" }));
  const grade = within(
    sales.getByRole("row", { name: /^92-grade gasoline sales / }),
  );
  expect(grade.getByRole("cell", { name: /^273,565\s*L$/ })).toBeVisible();
  expect(grade.getByRole("cell", { name: "Example" })).toBeVisible();
  expect(sales.queryByText("92#汽油销量")).toBeNull();
});

it("shows the energy charging and discount sections with their own metrics", () => {
  render(
    <BusinessReport
      topic="energy"
      data={overview(
        [
          metric("kwh", ["充电量", "Charging volume"], "kWh", {
            d: 0,
            m: 32768,
          }),
        ],
        "m",
      )}
      dim="m"
      level="branch"
      locale="zh"
      onMetric={vi.fn()}
    />,
  );

  const charging = selectSection("充电量分析");
  const volume = within(
    charging.getByRole("row", { name: /^(当期)?累计充电量 / }),
  );
  expect(volume.getByRole("cell", { name: /^32,768\s*kWh$/ })).toBeVisible();
  expect(volume.getByRole("cell", { name: "实绩" })).toBeVisible();

  const discounts = selectSection("折扣与毛利");
  const fuelDiscount = within(
    discounts.getByRole("row", { name: /^充电油惠折扣 / }),
  );
  expect(
    fuelDiscount.getByRole("cell", { name: /^1,683\s*元$/ }),
  ).toBeVisible();
  expect(fuelDiscount.getByRole("cell", { name: "示例" })).toBeVisible();
  expect(fuelDiscount.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("button", { name: "客户分析" })).toBeNull();
});

it("keeps the legacy oil report and refreshes readings by organization and period", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  const units: AmoebaBusinessUnit[] = [
    { department_id: 1, parent_id: null, name: "湖北公司", level: "province" },
    { department_id: 2, parent_id: 1, name: "宜昌分公司", level: "branch" },
    { department_id: 3, parent_id: 2, name: "测试站", level: "station" },
  ];
  vi.spyOn(amoebaApi, "hierarchy").mockResolvedValue(units);
  vi.spyOn(amoebaApi, "tree").mockResolvedValue({
    departments: units,
    restricted: false,
  });
  vi.spyOn(amoebaApi, "sharedBoards").mockResolvedValue([]);
  let provinceTotal = 7;
  const query = vi
    .spyOn(amoebaApi, "overview")
    .mockImplementation(async ({ dept, dim }) => ({
      ...overview(
        [
          metric("gas", ["汽油销量", "Gasoline sales"], "吨", {
            d: dept === 3 ? 6 : provinceTotal,
            m: 120,
          }),
          metric("die", ["柴油销量", "Diesel sales"], "吨", { d: null }),
        ],
        dim,
      ),
      supported_metric_keys: ["gas", "die"],
    }));
  await act(async () => {
    render(
      <BoardPeriodProvider>
        <BoardV3
          design={{
            tabs: [
              {
                id: "oil",
                name: "油气业务",
                enabled: true,
                config: {
                  template: "oil",
                  schemaVersion: 1,
                  chapters: [
                    {
                      id: "main",
                      title: "",
                      components: [
                        {
                          id: "legacy-details",
                          title: "",
                          kind: "legacy",
                          legacyBlock: "details",
                          width: "full",
                        },
                      ],
                    },
                  ],
                },
              },
            ],
            tabId: "oil",
            onTabChange: vi.fn(),
          }}
        />
      </BoardPeriodProvider>,
    );
  });
  expect(screen.queryByRole("button", { name: "切换看板章节" })).toBeNull();
  const initialSales = selectSection("销售分析");
  expect(
    initialSales.getByRole("row", { name: /^汽油销量 7\s*吨 实绩/ }),
  ).toBeVisible();
  expect(
    initialSales.getByRole("row", { name: "柴油销量 — 未上报" }),
  ).toBeVisible();
  expect(initialSales.queryByRole("row", { name: /^92#汽油销量 / })).toBeNull();
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      source: "business",
      dept: 1,
      dim: "d",
      asof: day,
    }),
  );

  provinceTotal = 42;
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));
  });
  const refreshedSales = selectSection("销售分析");
  expect(
    refreshedSales.getByRole("row", { name: /^汽油销量 42\s*吨 实绩/ }),
  ).toBeVisible();
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      source: "business",
      dept: 1,
      dim: "d",
      asof: day,
    }),
  );

  const levels = within(
    screen.getByRole("group", { name: "amoeba.workspace.organizationLevel" }),
  );
  await act(async () => {
    fireEvent.click(
      levels.getByRole("button", { name: "amoeba.workspace.levels.station" }),
    );
  });
  const stationSales = selectSection("销售分析");
  expect(
    stationSales.getByRole("row", { name: /^汽油销量 6\s*吨 实绩/ }),
  ).toBeVisible();
  expect(
    stationSales.getByRole("row", { name: /^92#汽油销量 .* L 示例$/ }),
  ).toBeVisible();
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      source: "business",
      dept: 3,
      dim: "d",
      asof: day,
    }),
  );

  fireEvent.click(
    screen.getByRole("button", { name: /amoeba\.workspace\.period ·/ }),
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("radio", { name: "amoeba.dim.m" }));
  });
  const monthlySales = selectSection("销售分析");
  expect(
    monthlySales.getByRole("row", { name: /^汽油销量 120\s*吨 实绩/ }),
  ).toBeVisible();
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      source: "business",
      dept: 3,
      dim: "m",
      asof: day,
    }),
  );
}, 15_000);
