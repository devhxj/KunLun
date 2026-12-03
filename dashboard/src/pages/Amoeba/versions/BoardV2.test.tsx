import { BoardPeriodProvider, useBoardPeriod } from "../BoardPeriod";
import { Blob } from "node:buffer";
import { readFile } from "node:fs/promises";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  amoebaApi,
  type AmoebaBusinessUnit,
  type AmoebaMetricCard,
  type AmoebaOverview,
  type AmoebaSharedBoard,
} from "../../../api/modules/amoeba";
import { loadBoardModule } from "./loader";

vi.mock("../../../hooks/useServerTimezone", () => ({
  useResolvedServerTimezone: () => "UTC",
}));

function unit(
  department_id: number,
  parent_id: number | null,
  name: string,
  level: AmoebaBusinessUnit["level"],
) {
  return { department_id, parent_id, name, level };
}
const units = [
  unit(1, null, "省公司甲", "province"),
  unit(2, 1, "分公司乙", "branch"),
  ...Array.from({ length: 12 }, (_, i) =>
    unit(10 + i, 2, `片区 ${i + 1}`, "area"),
  ),
  ...Array.from({ length: 12 }, (_, i) =>
    unit(30 + i, 10 + i, `服务站 ${i + 1}`, "station"),
  ),
];
function metric(key: string, name: string): AmoebaMetricCard {
  return {
    metric_key: key,
    category: "core",
    sort: 1,
    name_zh: name,
    name_en: name,
    unit: "吨",
    format: "number",
    color: "",
    note_en: "",
    note_zh: "含本站实绩",
    formula: "",
    dims: { d: 12, m: 30, y: 100 },
    comparisons: { d: 5, m: 80, y: -2 },
    delta_pct: null,
    delta_kind: null,
    budget_pct: null,
    budget_value: null,
    spark: [
      { date: "2026-11-29", value: 7 },
      { date: "2026-11-30", value: 12 },
    ],
  };
}
async function openBoard(
  visible: AmoebaBusinessUnit[],
  boards: AmoebaSharedBoard[] = [],
  customize: (overview: AmoebaOverview) => AmoebaOverview = (data) => data,
  rangeStart?: string,
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  vi.spyOn(amoebaApi, "hierarchy").mockResolvedValue(visible);
  vi.spyOn(amoebaApi, "tree").mockResolvedValue({
    departments: visible,
    restricted: false,
  });
  vi.spyOn(amoebaApi, "sharedBoards").mockResolvedValue(boards);
  vi.spyOn(amoebaApi, "employeeRanking").mockResolvedValue([
    { name: "示例员工", department_id: 30, amount: 5200 },
  ]);
  vi.spyOn(amoebaApi, "leaves").mockResolvedValue({
    rows: [
      {
        department_id: 30,
        name: "服务站 1",
        value: 7,
        delta_pct: 2,
        share: 100,
      },
    ],
  });
  vi.spyOn(amoebaApi, "metricDetail").mockImplementation(async (key) => ({
    metric: metric(key, key === "gas" ? "汽油销量" : "油品销量"),
    trend: [{ date: "2026-11-01", value: 3 }],
    ranking: [{ department_id: 30, name: "分站明细甲", value: 7 }],
  }));
  const discounts = Array.from({ length: 9 }, (_, i) =>
    metric(`dis${i + 1}`, `折扣项目${i + 1}`),
  );
  const extraCards = [
    metric("die", "柴油销量"),
    {
      ...metric("ng", "天然气销量"),
      comparisons: { d: 30, m: 72, y: -2 },
    },
    { ...metric("kwh", "充电量"), unit: "kWh", spark: [] },
    {
      ...metric("rev", "非油收入"),
      unit: "元",
      format: "money" as const,
      comparisons: { d: -11, m: 65, y: -2 },
    },
    metric("pay", "综合绩效"),
    metric("oilPay", "油气兑现"),
    metric("nonPay", "非油兑现"),
    {
      ...metric("gasgp", "油品毛利"),
      unit: "元",
      dims: { d: -37, m: 30, y: 100 },
    },
    metric("nonoilgp", "非油毛利"),
    metric("dis", "折扣总额"),
    metric("dis_gas", "汽油折扣"),
    metric("dis_die", "柴油折扣"),
    metric("dis_non", "非油折扣"),
    metric("gprate", "非油毛利率"),
    ...discounts,
  ];
  const overview = vi
    .spyOn(amoebaApi, "overview")
    .mockImplementation(async ({ dept, dim, includeUnitValues }) =>
      customize({
        asof: "2026-11-30",
        dim,
        period_days: 1,
        metrics: {
          ...Object.fromEntries(extraCards.map((c) => [c.metric_key, c])),
          oil: {
            ...metric("oil", "油品销量"),
            budgets: { m: 1234, y: 5678 },
            previous_year: 145,
          },
          gas: metric("gas", "汽油销量"),
          profit: {
            ...metric("profit", "利润总额"),
            unit: "元",
            format: "money",
            dims: { d: dept === 30 ? 120 : 12, m: 30, y: 100 },
          },
        },
        groups: [
          {
            category: "core",
            metric_keys: ["oil", "ng", "kwh", "rev", "profit", "dis"],
          },
          { category: "category", metric_keys: ["gas", "die"] },
          { category: "profit", metric_keys: ["gasgp", "nonoilgp"] },
          { category: "pay", metric_keys: ["pay", "oilPay", "nonPay"] },
          {
            category: "discount",
            metric_keys: [
              "dis_gas",
              "dis_die",
              "dis_non",
              ...discounts.map((c) => c.metric_key),
            ],
          },
          { category: "ops", metric_keys: ["gprate"] },
        ],
        unit_values: includeUnitValues
          ? Object.fromEntries(
              visible.map((n) => [
                n.department_id,
                {
                  oil: n.department_id,
                  gas: dim === "m" ? n.department_id * 2 : -n.department_id,
                },
              ]),
            )
          : undefined,
      }),
    );
  const source = await readFile(
    "src/pages/Amoeba/versions/BoardV2.tsx",
    "utf8",
  );
  const { default: Board } = await loadBoardModule(
    source,
    1,
    "test-four-level-preset",
  );
  function RangeShortcut() {
    const { select } = useBoardPeriod();
    return (
      <button
        type="button"
        onClick={() =>
          select({ dim: "range", from: rangeStart, anchor: "2026-11-30" })
        }
      >
        整月日度测试区间
      </button>
    );
  }
  await act(async () => {
    render(
      <BoardPeriodProvider>
        {rangeStart && <RangeShortcut />}
        <Board />
      </BoardPeriodProvider>,
    );
  });
  return overview;
}
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(amoebaApi.hierarchy).mockRestore();
  vi.mocked(amoebaApi.sharedBoards).mockRestore();
  vi.mocked(amoebaApi.overview).mockRestore();
  for (const method of [
    amoebaApi.tree,
    amoebaApi.metricDetail,
    amoebaApi.employeeRanking,
    amoebaApi.leaves,
  ])
    vi.mocked(method).mockRestore();
});

it("shows the five overview sections in order and opens a metric in its topic", async () => {
  const request = await openBoard(units);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      includeUnitValues: false,
      includeComparison: false,
    }),
  );
  expect(screen.queryByRole("tab", { name: "完整报告" })).toBeNull();
  const overview = within(screen.getByRole("tabpanel", { name: "总览" }));
  const sections = [
    "运营小结",
    "核心指标",
    "分类销量与新能源",
    "效益类",
    "近期经营走势",
  ];
  expect(
    overview
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent),
  ).toEqual(sections);
  const core = within(
    overview.getByRole("heading", { name: "核心指标" }).closest("section")!,
  );
  const coreCards = core.getAllByRole("button");
  const metricNames = [
    "油品销量",
    "天然气销量",
    "充电量",
    "非油收入",
    "利润总额",
    "折扣总额",
  ];
  expect(coreCards).toHaveLength(metricNames.length);
  coreCards.forEach((card, index) => {
    expect(card).toHaveAccessibleName(new RegExp(metricNames[index]));
    expect(card).toHaveTextContent(/12/);
  });
  expect(overview.queryByRole("heading", { name: "辖内经营排名" })).toBeNull();
  expect(overview.queryByRole("region", { name: "当前指标" })).toBeNull();
  expect(overview.queryByRole("table")).toBeNull();
  const volumes = within(
    overview.getByRole("region", { name: "分类销量与新能源" }),
  );
  expect(volumes.getByText("汽油销量")).toBeVisible();
  expect(volumes.getByText("柴油销量")).toBeVisible();
  const benefits = within(overview.getByRole("region", { name: "效益类" }));
  expect(benefits.getByText("油品毛利")).toBeVisible();
  expect(benefits.getByText(/[-−]37/)).toBeVisible();
  const trend = within(overview.getByRole("region", { name: "近期经营走势" }));
  const trendPicker = within(trend.getByRole("group", { name: "指标" }));
  expect(trend.getByText("日度 · 吨")).toBeVisible();
  expect(
    trendPicker.getByRole("button", { name: "油品销量", pressed: true }),
  ).toBeVisible();
  fireEvent.click(trendPicker.getByRole("button", { name: "非油收入" }));
  expect(trend.getByText("日度 · 元")).toBeVisible();
  fireEvent.click(trendPicker.getByRole("button", { name: "充电量" }));
  expect(
    trendPicker.getByRole("button", { name: "充电量", pressed: true }),
  ).toBeVisible();
  expect(trend.getByText("暂无趋势数据")).toBeVisible();
  expect(
    screen.getByRole("tab", { name: "总览", selected: true }),
  ).toBeVisible();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(core.getByRole("button", { name: /充电量/ }));
  expect(
    screen.getByRole("tab", { name: "新能源", selected: true }),
  ).toBeVisible();
  expect(
    await screen.findByRole("heading", { name: "近七日走势 · 充电量" }),
  ).toBeVisible();
});

it("summarizes daily movement and highlights the lowest monthly budget attainment", async () => {
  await openBoard(units);
  const daily = screen.getByRole("region", { name: "运营小结" });
  expect(daily).toHaveTextContent(/利润总额为 12\s*元，较上日上升 5\.00%/);
  expect(daily).toHaveTextContent(/天然气销量为 12\s*吨，较上日上升 30\.00%/);
  fireEvent.click(screen.getByText("amoeba.dim.m", { selector: "label *" }));
  const monthly = await screen.findByRole("region", { name: "运营小结" });
  expect(monthly).toHaveTextContent(/利润总额为 30\s*元，完成月预算的 80\.0%/);
  expect(monthly).toHaveTextContent(/非油收入为 30\s*元，完成月预算的 65\.0%/);
});

it("fills empty metrics with flagged examples but keeps them out of the summary", async () => {
  // The source returns profit and charging empty; demo fill populates them.
  const empty = (card: AmoebaMetricCard) => ({
    ...card,
    dims: { d: null, m: null, y: null },
    comparisons: {},
    spark: [],
  });
  const request = await openBoard(units);
  const real = await request.mock.results[0].value;
  request.mockResolvedValue({
    ...real,
    metrics: {
      ...real.metrics,
      profit: empty(real.metrics.profit),
      kwh: empty(real.metrics.kwh),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));
  const core = within(await screen.findByRole("region", { name: "核心指标" }));
  const charging = core.getByRole("button", { name: /充电量/ });
  expect(within(charging).getByText("示例")).toBeVisible();
  expect(charging).not.toHaveTextContent("—");
  const summary = screen.getByRole("region", { name: "运营小结" });
  expect(summary).not.toHaveTextContent(/利润总额/);
  expect(summary).not.toHaveTextContent(/充电量/);
  expect(summary).toHaveTextContent(/油品销量为 12/);
  fireEvent.click(charging);
  const focus = within(await screen.findByRole("region", { name: "当前指标" }));
  expect(focus.getByText("示例")).toBeVisible();
  expect(screen.getByText(/接入真实数据后显示分站排名/)).toBeVisible();
  fireEvent.click(focus.getByRole("button", { name: "走势与分站明细" }));
  const detail = within(await screen.findByRole("dialog"));
  expect(detail.getByText("示例")).toBeInTheDocument();
  expect(detail.queryByRole("button", { name: "分站明细甲" })).toBeNull();
  expect(amoebaApi.metricDetail).not.toHaveBeenCalled();
  expect(amoebaApi.leaves).not.toHaveBeenCalled();
});

it("keeps the parent metric, child metric, period and unit linked across the oil topic drawer and rankings", async () => {
  await openBoard(units);
  fireEvent.click(screen.getByRole("tab", { name: "油品" }));
  const kpi = await screen.findByRole("button", {
    name: /油品销量.*含本站实绩/,
  });
  fireEvent.click(kpi);
  const focus = () => within(screen.getByRole("region", { name: "当前指标" }));
  const components = within(focus().getByRole("group", { name: "指标构成" }));
  expect(components.getAllByRole("button").map((b) => b.textContent)).toEqual([
    "汽油销量12 吨实绩",
    "柴油销量12 吨实绩",
  ]);
  fireEvent.click(components.getByRole("button", { name: /汽油销量/ }));
  expect(focus().getByRole("group", { name: "指标路径" })).toHaveTextContent(
    /油品销量.*汽油销量/,
  );
  expect(ranking("站点 · 前 10").getAllByRole("button")[0]).toHaveTextContent(
    "服务站 1",
  );
  expect(
    screen.getByRole("heading", { name: "近七日走势 · 汽油销量" }),
  ).toBeVisible();
  fireEvent.click(focus().getByRole("button", { name: "走势与分站明细" }));
  const detail = await screen.findByRole("dialog");
  expect(
    await within(detail).findByRole("button", { name: "分站明细甲" }),
  ).toBeVisible();
  expect(amoebaApi.metricDetail).toHaveBeenLastCalledWith("gas", {
    dept: 1,
    asof: "2026-11-30",
    dim: "d",
  });
  fireEvent.click(
    within(detail).getByText("amoeba.dim.m", { selector: "label *" }),
  );
  expect(
    await within(detail).findByRole("button", { name: "分站明细甲" }),
  ).toBeVisible();
  expect(amoebaApi.metricDetail).toHaveBeenLastCalledWith("gas", {
    dept: 1,
    asof: "2026-11-30",
    dim: "m",
  });
  fireEvent.click(within(detail).getByRole("button", { name: "分站明细甲" }));
  expect(
    within(screen.getByRole("navigation")).getByText("服务站 1"),
  ).toHaveAttribute("aria-current", "page");
  await screen.findByRole("region", { name: "当前指标" });
  expect(focus().getByRole("group", { name: "指标路径" })).toHaveTextContent(
    /油品销量.*汽油销量/,
  );
  expect(
    within(await screen.findByRole("table")).getByRole("row", { name: /当月/ }),
  ).toHaveTextContent("30 吨");
  fireEvent.click(focus().getByRole("button", { name: "走势与分站明细" }));
  const peer = await screen.findByRole("dialog");
  expect(
    await within(peer).findByText(/amoeba.drawer.ranking · 片区 1/),
  ).toBeVisible();
  expect(amoebaApi.leaves).toHaveBeenLastCalledWith({
    metric: "gas",
    dept: 10,
    asof: "2026-11-30",
    dim: "m",
  });
  fireEvent.click(within(peer).getByRole("button", { name: /close/i }));
  fireEvent.click(
    within(screen.getByRole("navigation")).getByRole("button", {
      name: "省公司甲",
    }),
  );
  await screen.findByRole("heading", { name: "站点 · 前 10" });
  expect(ranking("站点 · 前 10").getAllByRole("button")[0]).toHaveTextContent(
    "服务站 12",
  );
  expect(screen.getByRole("tab", { name: "油品" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  fireEvent.click(focus().getByRole("button", { name: /^油品销量/ }));
  expect(
    screen.getByRole("heading", { name: "近七日走势 · 油品销量" }),
  ).toBeVisible();
}, 10000);

it("retains discount detail in finance and employee pay in compensation", async () => {
  await openBoard(units);
  fireEvent.click(screen.getByRole("tab", { name: "财务" }));
  fireEvent.click(
    await screen.findByRole("button", { name: /折扣总额.*含本站实绩/ }),
  );
  const focus = within(screen.getByRole("region", { name: "当前指标" }));
  expect(
    within(focus.getByRole("group", { name: "按承担业务" })).getAllByRole(
      "button",
    ),
  ).toHaveLength(3);
  expect(focus.queryByRole("button", { name: /折扣项目2/ })).toBeNull();
  const table = screen
    .getByRole("columnheader", { name: "折扣项目" })
    .closest("table")!;
  expect(
    within(table).getAllByRole("button", { name: /折扣项目/ }),
  ).toHaveLength(9);
  expect(within(table).getByText("项目合计与折扣总额不一致。")).toBeVisible();
  expect(within(table).queryByText("100%")).toBeNull();
  fireEvent.click(within(table).getByRole("button", { name: /折扣项目2/ }));
  expect(
    screen.getByRole("heading", { name: "近七日走势 · 折扣项目2" }),
  ).toBeVisible();
  expect(
    within(table).getByRole("button", { name: /折扣项目2/, pressed: true }),
  ).toBeVisible();
  expect(amoebaApi.employeeRanking).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("tab", { name: "即时薪酬" }));
  expect(await screen.findByText(/示例员工/)).toBeVisible();
  expect(amoebaApi.employeeRanking).toHaveBeenCalledWith(1, "2026-11");
});

it("keeps tiny losses on the negative side and labels incomplete gross profit", async () => {
  await openBoard(units, [], (data) => {
    data.metrics.gasgp.dims.d = -1;
    data.metrics.nonoilgp.dims.d = 1000;
    return data;
  });
  const gross = screen.getByRole("region", { name: "效益类" });
  const axis = gross.querySelector("u")!;
  const loss = gross.querySelector<HTMLElement>(".gross-track i.is-loss")!;
  expect(
    parseFloat(loss.style.left) + parseFloat(loss.style.width),
  ).toBeLessThanOrEqual(parseFloat(axis.style.left));
  expect(
    within(gross).getByText("已报业务毛利小计").parentElement,
  ).toHaveTextContent("999");
  expect(within(gross).queryByText("四项业务毛利合计")).toBeNull();
});

it("uses proportional widths for sub-tonne sales without letting labels determine segment sizes", async () => {
  await openBoard(units, [], (data) => {
    data.metrics.gas.dims.d = 0.3;
    data.metrics.die.dims.d = 0.1;
    data.metrics.lng = { ...metric("lng", "LNG销量"), dims: { d: 0.06 } };
    data.metrics.cng = { ...metric("cng", "CNG销量"), dims: { d: 0.04 } };
    return data;
  });
  const sales = within(
    screen.getByRole("region", { name: "分类销量与新能源" }),
  );
  const bar = sales.getByRole("img", {
    name: /汽油销量 60.0%.*柴油销量 20.0%.*CNG销量 8.0%/,
  });
  const segments = Array.from(bar.querySelectorAll("i"));
  expect(segments.map((segment) => segment.style.flexBasis)).toEqual([
    "0px",
    "0px",
    "0px",
    "0px",
  ]);
  expect(segments.map((segment) => Number(segment.style.flexGrow))).toEqual([
    60, 20, 12, 8,
  ]);
});

it("keeps a single reported offer selectable without claiming it is the total", async () => {
  await openBoard(units, [], (data) => {
    data.groups.find(({ category }) => category === "discount")!.metric_keys = [
      "dis1",
    ];
    data.groups
      .find(({ category }) => category === "profit")!
      .metric_keys.push("profit");
    return data;
  });
  fireEvent.click(screen.getByRole("tab", { name: "财务" }));
  const table = within(
    await screen.findByRole("table", { name: "九项折扣构成" }),
  );
  expect(screen.getAllByRole("button", { name: /^利润总额/ })).toHaveLength(1);
  expect(table.getByRole("row", { name: /折扣项目1.*实绩/ })).toHaveTextContent(
    "12 吨—",
  );
  expect(table.getByRole("row", { name: /已报折扣小计/ })).toHaveTextContent(
    "12 吨—",
  );
  expect(table.queryByText("100%")).toBeNull();
  fireEvent.click(table.getByRole("button", { name: /折扣项目1/ }));
  expect(
    table.getByRole("button", { name: /折扣项目1/, pressed: true }),
  ).toBeVisible();
  expect(screen.getByRole("region", { name: "当前指标" })).toHaveTextContent(
    "实绩",
  );
});

it("shows example shares with proportional bars when the nine items reconcile", async () => {
  await openBoard(units, [], (data) => {
    data.metrics.dis.dims.d = 108;
    data.metrics.dis1.dims = {};
    data.metrics.dis1.spark = [];
    data.metrics.dis2.dims.d = 24;
    data.metrics.dis3.dims.d = 0;
    return data;
  });
  fireEvent.click(screen.getByRole("tab", { name: "财务" }));
  const table = within(
    await screen.findByRole("table", { name: "九项折扣构成" }),
  );
  expect(table.getByRole("columnheader", { name: "示例占比" })).toBeVisible();
  const example = table.getByRole("row", { name: /折扣项目1 示例/ });
  expect(within(example).getByRole("cell", { name: "11.1%" })).toBeVisible();
  const reported = table.getByRole("row", { name: /折扣项目2 实绩/ });
  expect(
    within(reported).getByRole("cell", { name: "22.2%" }).querySelector("i"),
  ).toHaveStyle({ width: `${(24 / 108) * 100}%` });
  expect(table.getByRole("row", { name: /示例折扣合计/ })).toHaveTextContent(
    "108 吨100%",
  );
});

it("uses the full custom date range to average signed observations including zero and labels the last available date", async () => {
  await openBoard(
    units,
    [],
    (data) => {
      data.metrics.oil.spark = [
        ...(data.dim === "range" ? [{ date: "2026-11-01", value: -14 }] : []),
        { date: "2026-11-24", value: -9 },
        { date: "2026-11-27", value: 0 },
        { date: "2026-11-29", value: 3 },
      ];
      return data;
    },
    "2026-11-01",
  );
  fireEvent.click(screen.getByRole("button", { name: "整月日度测试区间" }));
  const trend = within(
    await screen.findByRole("region", { name: "近期经营走势" }),
  );
  expect(trend.getByText("最近有值日", { exact: false })).toHaveTextContent(
    "2026-11-29",
  );
  expect(trend.getByText("日均值 · -5 吨")).toBeVisible();
  expect(trend.getByText("2026-11-01 – 2026-11-30")).toBeVisible();
  expect(trend.getByText("部分日期无数据。")).toBeVisible();
});
function ranking(heading: string) {
  return within(
    screen.getByRole("heading", { name: heading }).closest("section")!,
  );
}

it("reorders the top ten with the metric and period and retains both on drill-down and return", async () => {
  const overview = await openBoard(units);
  await screen.findByRole("heading", { name: "湖北销售三级看板" });
  fireEvent.click(screen.getByRole("tab", { name: "油品" }));
  await screen.findByRole("heading", { name: "站点 · 前 10" });
  expect(ranking("分公司 · 对比").getAllByRole("button")).toHaveLength(1);
  expect(ranking("片区 · 前 10").getAllByRole("button")).toHaveLength(10);
  const stations = () => ranking("站点 · 前 10").getAllByRole("button");
  expect(stations()).toHaveLength(10);
  expect(stations()[0]).toHaveTextContent("服务站 12");
  expect(stations()[9]).toHaveTextContent("服务站 3");
  fireEvent.click(
    within(screen.getByRole("group", { name: "指标构成" })).getByRole(
      "button",
      { name: /汽油销量/ },
    ),
  );
  expect(stations()[0]).toHaveTextContent("服务站 1");
  expect(overview).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("amoeba.dim.m", { selector: "label *" }));
  await screen.findByRole("heading", { name: "站点 · 前 10" });
  expect(stations()[0]).toHaveTextContent("服务站 12");
  fireEvent.click(stations()[0]);
  const table = await screen.findByRole("table");
  expect(within(table).getByRole("row", { name: /当月/ })).toHaveTextContent(
    "30 吨预算达成 80.0%",
  );
  expect(screen.queryByRole("heading", { name: "辖内经营排名" })).toBeNull();
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ dept: 41, dim: "m", includeUnitValues: false }),
  );
  const nav = within(screen.getByRole("navigation"));
  expect(nav.getAllByRole("button").map((b) => b.textContent)).toEqual([
    "省公司甲",
    "分公司乙",
    "片区 12",
  ]);
  fireEvent.click(nav.getByRole("button", { name: "分公司乙" }));
  await screen.findByRole("heading", { name: "片区 · 对比" });
  expect(ranking("片区 · 对比").getAllByRole("button")).toHaveLength(12);
  expect(screen.getByRole("tab", { name: "油品" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(stations()[0]).toHaveTextContent("82 吨");
  fireEvent.click(ranking("片区 · 对比").getAllByRole("button")[0]);
  await screen.findByRole("heading", { name: "站点 · 对比" });
  expect(ranking("站点 · 对比").getAllByRole("button")).toHaveLength(1);
  expect(ranking("站点 · 对比").getByRole("button")).toHaveTextContent(
    "服务站 12",
  );
});

it("switches organizations through the V1 search dialog and keeps the selected metric and period", async () => {
  const overview = await openBoard(units);
  const trigger = await screen.findByRole("button", {
    name: "amoeba.workspace.organization",
  });
  expect(screen.queryByRole("combobox", { name: "切换机构" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "油品" }));
  fireEvent.click(screen.getByText("amoeba.dim.m", { selector: "label *" }));
  const components = await screen.findByRole("group", { name: "指标构成" });
  fireEvent.click(within(components).getByRole("button", { name: /汽油销量/ }));
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", {
    name: "amoeba.workspace.organization",
  });
  fireEvent.change(
    within(dialog).getByRole("searchbox", { name: "amoeba.tree.search" }),
    { target: { value: "服务站 12" } },
  );
  expect(within(dialog).getByText("片区 12")).toBeInTheDocument();
  expect(within(dialog).queryByText("服务站 1")).toBeNull();
  fireEvent.click(within(dialog).getByText("服务站 12"));
  await screen.findByRole("heading", { name: "近七日走势 · 汽油销量" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    screen.getByRole("heading", { level: 1, name: "湖北销售三级看板" }),
  ).toBeVisible();
  expect(
    within(screen.getByRole("navigation")).getByText("服务站 12"),
  ).toHaveAttribute("aria-current", "page");
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ dept: 41, dim: "m", asof: "2026-11-30" }),
  );
  fireEvent.click(trigger);
  const reopened = await screen.findByRole("dialog", {
    name: "amoeba.workspace.organization",
  });
  expect(
    within(reopened).getByRole("searchbox", { name: "amoeba.tree.search" }),
  ).toHaveValue("");
  expect(within(reopened).getByText("服务站 12")).toBeInTheDocument();
  fireEvent.click(
    within(reopened).getByRole("button", { name: "amoeba.tree.all" }),
  );
  await waitFor(() => {
    expect(
      within(screen.getByRole("navigation")).getByText("省公司甲"),
    ).toHaveAttribute("aria-current", "page");
  });
  expect(
    screen.getByRole("heading", { level: 1, name: "湖北销售三级看板" }),
  ).toBeVisible();
});

it("opens a station-only account at its station and limits the return path", async () => {
  const overview = await openBoard([unit(30, null, "服务站 1", "station")]);
  await screen.findByRole("heading", { name: "核心指标" });
  expect(
    screen.getByRole("heading", { level: 1, name: "湖北销售三级看板" }),
  ).toBeVisible();
  expect(screen.getByRole("region", { name: "运营小结" })).toHaveTextContent(
    /利润总额为 120\s*元/,
  );
  const trail = within(screen.getByRole("navigation"));
  expect(trail.getByText("服务站 1")).toHaveAttribute("aria-current", "page");
  expect(trail.queryByRole("button")).toBeNull();
  expect(overview).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ dept: 30, includeUnitValues: false }),
  );
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "油品" }));
  expect(await screen.findByRole("table")).toBeVisible();
});

it("shows period, organization and refresh in order above the branch breadcrumb", async () => {
  await openBoard([unit(2, null, "分公司乙", "branch")]);
  const title = screen.getByRole("heading", {
    level: 1,
    name: "湖北销售三级看板",
  });
  const breadcrumb = screen.getByRole("navigation");
  expect(within(breadcrumb).getByText("分公司乙")).toHaveAttribute(
    "aria-current",
    "page",
  );
  const organization = screen.getByRole("button", {
    name: "amoeba.workspace.organization",
  });
  const period = screen.getByRole("radiogroup", {
    name: "amoeba.workspace.period",
  });
  const date = screen.getByRole("button", {
    name: /^amoeba.workspace.period ·/,
  });
  const refresh = screen.getByRole("button", { name: "刷新数据" });
  const tabs = screen.getByRole("tablist", { name: "经营专题" });
  const headerItems = [
    title,
    period,
    date,
    organization,
    refresh,
    breadcrumb,
    tabs,
  ];
  for (let index = 1; index < headerItems.length; index++) {
    expect(
      headerItems[index - 1].compareDocumentPosition(headerItems[index]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  }
});

it("keeps the current tab selector, page buttons, and progress in sync", async () => {
  await openBoard(units);
  expect(
    screen.getByRole("heading", { name: "湖北销售三级看板" }),
  ).toBeVisible();
  expect(screen.queryByText(/数据截至/)).toBeNull();
  const jump = screen.getByRole("button", { name: /^跳转到页签/ });
  const previous = screen.getByRole("button", { name: "上一页" });
  const next = screen.getByRole("button", { name: "下一页" });
  const position = within(next.parentElement!).getByRole("status");
  expect(jump).toHaveTextContent("总览");
  expect(previous).toBeDisabled();
  fireEvent.keyDown(jump, { key: "ArrowDown" });
  const menu = within(await screen.findByRole("menu", { name: "跳转到页签" }));
  await waitFor(() =>
    expect(
      menu.getByRole("menuitemradio", { name: "总览", checked: true }),
    ).toBeVisible(),
  );
  fireEvent.click(menu.getByRole("menuitemradio", { name: "非油" }));
  expect(jump).toHaveAttribute("aria-expanded", "false");
  expect(jump).toHaveTextContent("非油");
  expect(
    screen.getByRole("tab", { name: "非油", selected: true }),
  ).toBeVisible();
  expect(position).toHaveTextContent("3/6");
  fireEvent.click(next);
  expect(jump).toHaveTextContent("新能源");
  fireEvent.click(previous);
  expect(jump).toHaveTextContent("非油");
  fireEvent.click(screen.getByRole("tab", { name: "即时薪酬" }));
  expect(jump).toHaveTextContent("即时薪酬");
  expect(next).toBeDisabled();
  expect(position).toHaveTextContent("6/6");
  expect(document.querySelector(".topic-progress")).toHaveStyle({
    width: "100%",
  });
});

it("opens shared dashboards with a simplified header and restores the reporting period on return", async () => {
  const makeBoard = (
    id: string,
    filename: string,
    name = filename,
  ): AmoebaSharedBoard => ({
    id,
    filename,
    name,
    created_at: 0,
    visibility: "all",
    group_ids: [],
    role_ids: [],
    department_ids: [],
    can_withdraw: false,
  });
  const read = vi
    .spyOn(amoebaApi, "readSharedBoard")
    .mockImplementation(
      async (id) => new Blob(["<h1>" + id + "</h1>"], { type: "text/html" }),
    );
  try {
    const overview = await openBoard(units, [
      makeBoard("first", "会员经营.html"),
      makeBoard("second", "Stock.html", "库存盘点"),
    ]);
    const tabs = within(
      await screen.findByRole("tablist", { name: "经营专题" }),
    ).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "总览",
      "油品",
      "非油",
      "新能源",
      "财务",
      "即时薪酬",
      "会员经营",
      "库存盘点",
    ]);
    const more = screen.getByRole("button", { name: "我的看板" });
    fireEvent.click(more);
    const confirm = within(
      await screen.findByRole("dialog", { name: "离开三级看板？" }),
    );
    await waitFor(() =>
      expect(confirm.getByText("确认后将前往个人看板中心。")).toBeVisible(),
    );
    expect(confirm.getByRole("link", { name: "前往" })).toHaveAttribute(
      "href",
      "my-static-boards",
    );
    fireEvent.click(confirm.getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.click(tabs[2]);
    expect(
      await screen.findByRole("heading", { name: "近七日走势 · 非油收入" }),
    ).toBeVisible();
    fireEvent.click(tabs[3]);
    expect(
      screen.getByRole("heading", { name: "近七日走势 · 天然气销量" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "amoeba.dim.m" }));
    await screen.findByRole("heading", { name: "近七日走势 · 天然气销量" });
    const header = within(screen.getByRole("banner"));
    const reportingPeriod = "amoeba.workspace.period";
    const controlNames = [
      /^amoeba\.workspace\.period ·/,
      "amoeba.workspace.organization",
      "刷新数据",
      "打印当前视图",
    ];
    expect(
      header.getByRole("radiogroup", { name: reportingPeriod }),
    ).toBeVisible();
    controlNames.forEach((name) => {
      expect(header.getByRole("button", { name })).toBeVisible();
    });
    expect(header.getByRole("navigation")).toHaveTextContent("省公司甲");
    fireEvent.click(tabs[6]);
    expect(await screen.findByTitle("会员经营.html")).toHaveAttribute(
      "sandbox",
      "allow-scripts",
    );
    expect(
      header.queryByRole("radiogroup", { name: reportingPeriod }),
    ).toBeNull();
    controlNames.forEach((name) => {
      expect(header.queryByRole("button", { name })).toBeNull();
    });
    expect(header.queryByRole("navigation")).toBeNull();
    fireEvent.keyDown(tabs[6], { key: "ArrowRight" });
    const frame = await screen.findByTitle("库存盘点");
    expect(frame.getAttribute("srcdoc")).toContain("<h1>second</h1>");
    expect(frame.getAttribute("srcdoc")).toContain(
      "script-src 'unsafe-inline'",
    );
    expect(read).toHaveBeenLastCalledWith("second", expect.any(AbortSignal));
    fireEvent.keyDown(tabs[7], { key: "Home" });
    expect(
      await screen.findByRole("heading", { name: "核心指标" }),
    ).toBeVisible();
    expect(header.getByRole("radio", { name: "amoeba.dim.m" })).toBeChecked();
    controlNames.forEach((name) => {
      expect(header.getByRole("button", { name })).toBeVisible();
    });
    expect(header.getByRole("navigation")).toHaveTextContent("省公司甲");
    expect(overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ dept: 1, dim: "m", asof: "2026-11-30" }),
    );
  } finally {
    read.mockRestore();
  }
});
