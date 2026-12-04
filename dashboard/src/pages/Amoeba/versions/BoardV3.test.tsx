import { readFile } from "node:fs/promises";
import { Blob } from "node:buffer";
import { useState, type ReactNode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  amoebaApi,
  type AmoebaMetricCard,
  type AmoebaOverview,
} from "../../../api/modules/amoeba";
import { BoardPeriodProvider, useBoardPeriod } from "../BoardPeriod";
import BoardV3, { type V3BoardDesign } from "./BoardV3";
import { loadBoardModule } from "./loader";

vi.mock("../../../hooks/useServerTimezone", () => ({
  useResolvedServerTimezone: () => "UTC",
}));

const units = [
  { department_id: 1, parent_id: null, name: "省公司", level: "province" },
  { department_id: 2, parent_id: 1, name: "分公司", level: "branch" },
  { department_id: 3, parent_id: 2, name: "服务站", level: "station" },
] as const;

const stockBoard = {
  id: "vis",
  name: "库存盘点",
  filename: "stock.html",
  visibility: "all" as const,
  group_ids: [],
  role_ids: [],
  department_ids: [],
  can_withdraw: false,
  created_at: 0,
};

function metric(
  metric_key: string,
  name_zh: string,
  value: number | null,
  extra: Partial<AmoebaMetricCard> = {},
): AmoebaMetricCard {
  return {
    metric_key,
    name_zh,
    name_en: name_zh,
    category: "core",
    sort: 1,
    unit: "吨",
    format: "number",
    color: "",
    note_en: "",
    note_zh: "",
    formula: "",
    dims: { d: value, m: value, y: value },
    comparisons: { d: 3, m: 75, y: 5 },
    delta_pct: null,
    delta_kind: null,
    budget_pct: null,
    budget_value: null,
    spark:
      value == null
        ? []
        : [
            { date: "2026-11-29", value: value + 2 },
            { date: "2026-11-30", value },
          ],
    ...extra,
  };
}

let Board: Awaited<ReturnType<typeof loadBoardModule>>["default"];
beforeAll(async () => {
  const source = await readFile(
    "src/pages/Amoeba/versions/BoardV3.tsx",
    "utf8",
  );
  ({ default: Board } = await loadBoardModule(source, 1, "v3-regression"));
});

afterEach(() => {
  [
    amoebaApi.hierarchy,
    amoebaApi.tree,
    amoebaApi.sharedBoards,
    amoebaApi.readSharedBoard,
    amoebaApi.overview,
    amoebaApi.employeeRanking,
  ].forEach((method) => {
    if (vi.isMockFunction(method)) method.mockRestore();
  });
  vi.useRealTimers();
});

async function openBoard(
  sales: { gas: number | null; cng: number | null } = { gas: 24, cng: 6 },
  serve?: (
    response: AmoebaOverview,
    asof: string | undefined,
  ) => AmoebaOverview,
  board?: ReactNode,
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  vi.spyOn(amoebaApi, "hierarchy").mockResolvedValue([...units]);
  vi.spyOn(amoebaApi, "tree").mockResolvedValue({
    departments: [...units],
    restricted: false,
  });
  const sharedBoards = vi
    .spyOn(amoebaApi, "sharedBoards")
    .mockResolvedValue([stockBoard]);
  vi.spyOn(amoebaApi, "readSharedBoard").mockImplementation(
    async () => new Blob(["<h1>库存明细</h1>"], { type: "text/html" }),
  );
  const employeeRanking = vi
    .spyOn(amoebaApi, "employeeRanking")
    .mockResolvedValue([{ name: "员工甲", department_id: 3, amount: 321 }]);
  const cards = [
    metric("oil", "油品销量", 30, {
      spark: [
        { date: "2026-11-23", value: 520 },
        { date: "2026-11-27", value: null },
        { date: "2026-11-29", value: 32 },
        { date: "2026-11-30", value: 30 },
      ],
    }),
    metric("ng", "天然气销量", 18),
    metric("kwh", "充电量", null, { unit: "kWh" }),
    metric("rev", "非油收入", 21, { unit: "元", format: "money", spark: [] }),
    metric("profit", "利润总额", 12, { unit: "元", format: "money" }),
    metric("dis", "折扣总额", 9, { unit: "元", format: "money" }),
    metric("gas", "汽油销量", sales.gas),
    metric("die", "柴油销量", 6),
    metric("lng", "LNG销量", 12),
    metric("cng", "CNG销量", sales.cng),
    metric("gasgp", "油品毛利", -8, { unit: "元", format: "money" }),
    metric("nonoilgp", "非油毛利", 20, { unit: "元", format: "money" }),
    metric("tonnonoilgp", "吨油非油毛利", 10),
    metric("gprate", "非油毛利率", 17, { unit: "%", format: "percent" }),
    metric("pay", "综合绩效", 30, { unit: "元", format: "money" }),
    ...Array.from({ length: 9 }, (_, i) =>
      metric(`dis${i + 1}`, `折扣项目${i + 1}`, 1),
    ),
  ];
  const overview = vi
    .spyOn(amoebaApi, "overview")
    .mockImplementation(async ({ dim, includeUnitValues, asof }) => {
      const response: AmoebaOverview = {
        asof: asof ?? "2026-11-30",
        dim,
        period_days: 1,
        metrics: Object.fromEntries(
          cards.map((card) => [card.metric_key, card]),
        ),
        groups: [
          {
            category: "core",
            metric_keys: ["oil", "ng", "kwh", "rev", "profit", "dis"],
          },
          { category: "category", metric_keys: ["gas", "die", "lng", "cng"] },
          {
            category: "profit",
            metric_keys: ["gasgp", "nonoilgp", "tonnonoilgp"],
          },
          { category: "ops", metric_keys: ["gprate"] },
          { category: "pay", metric_keys: ["pay"] },
          {
            category: "discount",
            metric_keys: Array.from({ length: 9 }, (_, i) => `dis${i + 1}`),
          },
        ],
        unit_values: includeUnitValues
          ? { 2: { oil: 14, gprate: 18 }, 3: { oil: 7, gprate: 20 } }
          : undefined,
      };
      return serve ? serve(response, asof) : response;
    });
  await act(async () => {
    render(
      <BoardPeriodProvider>
        {serve && <ExplicitPeriod />}
        {board ?? <Board />}
      </BoardPeriodProvider>,
    );
  });
  return { employeeRanking, overview, sharedBoards };
}

const overviewTab = {
  id: "core",
  name: "全省经营",
  enabled: true,
  config: {
    template: "core",
    blocks: ["summary", "kpis", "sales", "gross", "trend"],
  },
};
const financeTab = {
  id: "finance",
  name: "财务与折扣",
  enabled: true,
  config: {
    template: "finance",
    blocks: ["discounts", "trend"],
    chartStyle: "table",
  },
};

function ComposedBoard({ tabs }: Pick<V3BoardDesign, "tabs">) {
  const [tabId, setTabId] = useState("core");
  return (
    <BoardV3
      design={{
        tabs,
        tabId,
        onTabChange: setTabId,
        frame: {
          title: "销售驾驶舱",
          accent: "#123456",
          density: "compact",
          headerStyle: "tinted",
        },
      }}
    />
  );
}

it("uses stable business IDs for overview drilldown and renders finance block order and chart style", async () => {
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[financeTab, overviewTab]} />,
  );
  expect(screen.getByRole("heading", { name: "销售驾驶舱" })).toBeVisible();
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "财务与折扣",
    "全省经营",
  ]);
  const kpis = within(screen.getByRole("region", { name: "核心指标" }));
  fireEvent.click(kpis.getByRole("button", { name: /折扣总额/ }));
  const discount = await screen.findByRole("table", { name: "九项折扣构成" });
  const trend = screen.getByRole("heading", { name: "近七日走势 · 折扣总额" });
  expect(
    screen.getByRole("tab", { name: "财务与折扣", selected: true }),
  ).toBeVisible();
  expect(
    discount.compareDocumentPosition(trend) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(discount.querySelector(".offer-share i")).toBeNull();
  expect(screen.queryByRole("region", { name: "业务毛利情况" })).toBeNull();
});

it("falls back to the first enabled tab and displays disabled drilldown metrics as readings", async () => {
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard
      tabs={[
        { ...overviewTab, enabled: false },
        { ...financeTab, enabled: false },
        { ...overviewTab, id: "company" },
      ]}
    />,
  );
  expect(
    screen.getByRole("tab", { name: "全省经营", selected: true }),
  ).toBeVisible();
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  const kpis = within(screen.getByRole("region", { name: "核心指标" }));
  expect(kpis.getByText("折扣总额")).toBeVisible();
  expect(kpis.queryByRole("button", { name: /折扣总额/ })).toBeNull();
});

it("renders only configured overview metrics and supports independently removing chart blocks", async () => {
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard
      tabs={[
        {
          ...overviewTab,
          config: {
            template: "core",
            blocks: ["kpis"],
            metrics: ["rev", "gasgp"],
          },
        },
      ]}
    />,
  );
  const kpis = within(screen.getByRole("region", { name: "核心指标" }));
  expect(
    kpis.getAllByRole("group").map((card) => card.getAttribute("aria-label")),
  ).toEqual(["非油收入", "油品毛利"]);
  expect(screen.queryByRole("region", { name: "分类销量与新能源" })).toBeNull();
  expect(screen.queryByRole("region", { name: "运营小结" })).toBeNull();
});

it("opens visible static boards in the content panel and preserves the business period on return", async () => {
  await openBoard(
    undefined,
    (response) => response,
    <ComposedBoard tabs={[overviewTab]} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "手选 11 月 29 日" }));
  const period = /amoeba\.workspace\.period ·.*11月29日/;
  expect(screen.getByRole("button", { name: period })).toBeVisible();
  expect(screen.queryByRole("tab", { name: "库存盘点" })).toBeNull();
  fireEvent.keyDown(screen.getByRole("button", { name: "其他业务看板" }), {
    key: "ArrowDown",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "库存盘点" }));
  expect(await screen.findByTitle("库存盘点")).toHaveAttribute(
    "srcdoc",
    expect.stringContaining("库存明细"),
  );
  expect(amoebaApi.readSharedBoard).toHaveBeenCalledWith(
    "vis",
    expect.any(AbortSignal),
  );
  expect(screen.getByRole("heading", { name: "库存盘点" })).toBeVisible();
  expect(screen.queryByRole("button", { name: period })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "全省经营" }));
  expect(screen.getByRole("button", { name: period })).toBeVisible();
});

it("shows the empty business state while retaining visible static navigation", async () => {
  await openBoard(undefined, undefined, <ComposedBoard tabs={[]} />);
  expect(screen.getByText("暂无可用业务页签")).toBeVisible();
  expect(screen.getByRole("button", { name: "其他业务看板" })).toBeVisible();
});

it("revalidates sharing before showing static names and clears the open iframe when sharing is withdrawn", async () => {
  const otherBoard = { ...stockBoard, id: "other", name: "经营参考" };
  const { sharedBoards } = await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[overviewTab]} />,
  );
  const trigger = screen.getByRole("button", { name: "其他业务看板" });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("menuitem", { name: "库存盘点" }));
  expect(await screen.findByTitle("库存盘点")).toBeVisible();

  sharedBoards.mockResolvedValue([otherBoard]);
  fireEvent.click(trigger);
  expect(screen.queryByRole("menuitem", { name: "库存盘点" })).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("menuitem", { name: "经营参考" })).toBeVisible(),
  );
  expect(screen.queryByTitle("库存盘点")).toBeNull();
  expect(
    screen.getByRole("tab", { name: "全省经营", selected: true }),
  ).toBeVisible();
});

it("revalidates on browser focus and restores static navigation when sharing becomes visible again", async () => {
  const { sharedBoards } = await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[overviewTab]} />,
  );
  sharedBoards.mockResolvedValue([]);
  fireEvent(window, new Event("focus"));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "其他业务看板" })).toBeNull(),
  );

  sharedBoards.mockResolvedValue([stockBoard]);
  fireEvent(window, new Event("focus"));
  const trigger = await screen.findByRole("button", { name: "其他业务看板" });
  expect(screen.queryByRole("menuitem", { name: "库存盘点" })).toBeNull();
  fireEvent.click(trigger);
  await waitFor(() =>
    expect(screen.getByRole("menuitem", { name: "库存盘点" })).toBeVisible(),
  );
});

function ExplicitPeriod() {
  const { select } = useBoardPeriod();
  return (
    <button
      type="button"
      onClick={() => select({ dim: "d", anchor: "2026-11-29" })}
    >
      手选 11 月 29 日
    </button>
  );
}

function dailyActuals(
  response: AmoebaOverview,
  latestReported: string | null,
  oil: number | null,
) {
  return {
    ...response,
    latest_reported_date: latestReported,
    unit_values: undefined,
    metrics: Object.fromEntries(
      Object.entries(response.metrics).map(([key, card]) => [
        key,
        {
          ...card,
          dims: { ...card.dims, d: key === "oil" ? oil : null },
          spark: [],
        },
      ]),
    ),
  };
}

it("moves the default reporting day to the latest day with actuals and discloses both dates", async () => {
  const actualDay = "2026-11-28";
  const { overview } = await openBoard(undefined, (response, asof) =>
    dailyActuals(response, actualDay, asof === actualDay ? 17 : null),
  );
  const button = await screen.findByRole("button", {
    name: /amoeba\.workspace\.period ·.*11月28日/,
  });
  expect(button).toBeVisible();
  expect(overview.mock.calls.map(([request]) => request.asof)).toEqual([
    "2026-11-30",
    actualDay,
  ]);
  const actuals = within(screen.getByRole("region", { name: "核心指标" }));
  expect(actuals.getByRole("button", { name: /油品销量/ })).toHaveTextContent(
    /17\s*吨/,
  );
  expect(screen.getByRole("region", { name: "运营小结" })).toHaveTextContent(
    /油品销量.*17/,
  );
  expect(screen.getByText(/2026-11-30.*2026-11-28/)).toBeVisible();
});

it("keeps an explicitly selected empty day until the latest actual day is requested", async () => {
  const actualDay = "2026-11-28";
  const { overview } = await openBoard(undefined, (response, asof) =>
    dailyActuals(
      response,
      asof === "2026-11-30" ? "2026-11-30" : actualDay,
      asof === "2026-11-30" || asof === actualDay ? 17 : null,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "手选 11 月 29 日" }));
  const latest = await screen.findByRole("button", { name: /最近.*实绩/ });
  expect(
    screen.getByRole("button", {
      name: /amoeba\.workspace\.period ·.*11月29日/,
    }),
  ).toBeVisible();
  expect(overview.mock.calls.map(([request]) => request.asof)).toEqual([
    "2026-11-30",
    "2026-11-29",
  ]);
  fireEvent.click(latest);
  await screen.findByRole("region", { name: "核心指标" });
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ asof: actualDay, dim: "d" }),
  );
  expect(
    screen.getByRole("button", {
      name: /amoeba\.workspace\.period ·.*11月28日/,
    }),
  ).toBeVisible();
});

it.each([
  { name: "zero actual", latest: "2026-11-28", oil: 0 },
  { name: "nonzero actual", latest: "2026-11-28", oil: 8 },
  { name: "no available day", latest: null, oil: null },
])("preserves the default reporting day for $name", async ({ latest, oil }) => {
  const { overview } = await openBoard(undefined, (response) =>
    dailyActuals(response, latest, oil),
  );
  await screen.findByRole("region", { name: "运营小结" });
  expect(
    screen.getByRole("button", {
      name: /amoeba\.workspace\.period ·.*11月30日/,
    }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: /最近.*实绩/ })).toBeNull();
  expect(overview.mock.calls.map(([request]) => request.asof)).toEqual([
    "2026-11-30",
  ]);
});

it("pairs the six overview metrics and opens the clicked metric in its topic", async () => {
  await openBoard();
  const core = within(screen.getByRole("region", { name: "核心指标" }));
  expect(core.getAllByRole("button")).toHaveLength(6);
  for (const [lead, companion] of [
    ["油品销量", "天然气销量"],
    ["充电量", "非油收入"],
    ["利润总额", "折扣总额"],
  ]) {
    const pair = within(
      core.getByRole("group", { name: `${lead} / ${companion}` }),
    );
    expect(pair.getByRole("button", { name: new RegExp(lead) })).toBeVisible();
    expect(
      pair.getByRole("button", { name: new RegExp(companion) }),
    ).toBeVisible();
  }
  fireEvent.click(core.getByRole("button", { name: /非油收入/ }));
  expect(
    screen.getByRole("tab", { name: "非油", selected: true }),
  ).toBeVisible();
  expect(
    await screen.findByRole("heading", { name: "近七日走势 · 非油收入" }),
  ).toBeVisible();
});

it("opens metric ledger rows and keeps finance offers and employee pay available", async () => {
  const { employeeRanking } = await openBoard();
  fireEvent.click(screen.getByRole("tab", { name: "非油" }));
  const ledger = within(
    await screen.findByRole("table", { name: "经营指标明细" }),
  );
  const nonFuel = within(screen.getByRole("region", { name: "核心指标" }));
  expect(nonFuel.getByRole("button", { name: /非油收入/ })).toBeVisible();
  expect(nonFuel.getByRole("button", { name: /非油毛利(?!率)/ })).toBeVisible();
  expect(nonFuel.getByRole("button", { name: /非油毛利率/ })).toBeVisible();
  expect(
    ledger.getAllByRole("columnheader").map((heading) => heading.textContent),
  ).toEqual(["指标", "当期实绩", "单位", "较上日"]);
  expect(ledger.getByRole("button", { name: "吨油非油毛利" })).toBeVisible();
  expect(screen.getAllByRole("table")).toHaveLength(1);
  const margin = ledger.getByRole("button", { name: "非油毛利率" });
  expect(
    within(margin.closest("tr")!)
      .getAllByRole("cell")
      .slice(0, 3)
      .map((cell) => cell.textContent),
  ).toEqual(["17.0", "%", "+3.00%"]);
  fireEvent.click(margin);
  expect(margin).toHaveAttribute("aria-pressed", "true");
  expect(
    screen.getByRole("heading", { name: "近七日走势 · 非油毛利率" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "财务" }));
  const offers = within(
    await screen.findByRole("table", { name: "九项折扣构成" }),
  );
  expect(offers.getAllByRole("button", { name: /折扣项目/ })).toHaveLength(9);
  expect(screen.getByRole("region", { name: "业务毛利情况" })).toBeVisible();
  const finance = within(screen.getByRole("region", { name: "核心指标" }));
  expect(finance.getByRole("button", { name: /利润总额/ })).toHaveTextContent(
    "月预算达成75.0%",
  );
  const offer = offers.getByRole("button", { name: /折扣项目4/ });
  fireEvent.click(offer);
  expect(
    within(screen.getByRole("region", { name: "当前指标走势" })).getByRole(
      "heading",
      { name: "近七日走势 · 折扣项目4" },
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("tab", { name: "即时薪酬" }));
  expect(await screen.findByText(/员工甲/)).toBeVisible();
  expect(employeeRanking).toHaveBeenCalledWith(1, "2026-11");
});

it("keeps the selected oil metric when drilling from the ranking into a station", async () => {
  const { overview } = await openBoard();
  fireEvent.click(screen.getByRole("tab", { name: "油品" }));
  const ranking = await screen.findByRole("heading", { name: /站点 · 前/ });
  fireEvent.click(
    within(ranking.closest("section")!).getByRole("button", { name: /服务站/ }),
  );
  expect(
    await screen.findByRole("heading", { name: "本站指标明细" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "近七日走势 · 油品销量" }),
  ).toBeVisible();
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ dept: 3, includeUnitValues: false }),
  );
});

it("labels example data and shows seven-day trends only where observations exist", async () => {
  await openBoard();
  const charging = within(
    screen.getByRole("region", { name: "核心指标" }),
  ).getByRole("button", { name: /充电量/ });
  expect(within(charging).getByText("示例")).toBeVisible();
  expect(
    screen.getByRole("region", { name: "运营小结" }),
  ).not.toHaveTextContent("充电量");
  const trend = within(screen.getByRole("region", { name: /近期经营走势/ }));
  expect(trend.getByText(/日均值.*31.*吨/)).toBeVisible();
  fireEvent.click(trend.getByRole("button", { name: "非油收入" }));
  expect(trend.getByText("暂无趋势数据")).toBeVisible();
  fireEvent.click(charging);
  expect(await screen.findByText(/该指标为示例数据.*分站排名/)).toBeVisible();
  expect(screen.queryByRole("heading", { name: /站点 · 前/ })).toBeNull();
});

it("shows negative reported figures without a proportional sales chart", async () => {
  await openBoard({ gas: -24, cng: 6 });
  const sales = within(
    screen.getByRole("region", { name: /分类销量与新能源/ }),
  );
  expect(sales.getByText("销量含负值，详见分项。")).toBeVisible();
  expect(sales.queryByRole("img")).toBeNull();
  expect(sales.getByText(/-24\s*吨/)).toBeVisible();
  const gross = within(screen.getByRole("region", { name: /效益类/ }));
  const fuelProfit = gross.getByText("油品毛利").closest("dt")!;
  expect(fuelProfit.nextElementSibling).toHaveTextContent(/-8\s*元/);
});

it("shows missing category data without assigning it a sales share", async () => {
  await openBoard({ gas: null, cng: 6 });
  const sales = within(
    screen.getByRole("region", { name: /分类销量与新能源/ }),
  );
  expect(sales.getByText("部分分类销量缺失。")).toBeVisible();
  expect(sales.queryByRole("img")).toBeNull();
  expect(
    sales.getByText("汽油销量").closest("dt")!.nextElementSibling,
  ).toHaveTextContent("—");
});

it("shows a proportional sales chart when the reported categories reconcile", async () => {
  await openBoard();
  const sales = within(
    screen.getByRole("region", { name: /分类销量与新能源/ }),
  );
  expect(sales.getByRole("img", { name: /汽油销量 50\.0%/ })).toBeVisible();
});

it("restores the month and scope controls after a shared dashboard", async () => {
  const { overview } = await openBoard();
  fireEvent.click(screen.getByRole("radio", { name: "amoeba.dim.m" }));
  fireEvent.click(screen.getByRole("tab", { name: "库存盘点" }));
  const frame = await screen.findByTitle("库存盘点");
  expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  expect(frame.getAttribute("srcdoc")).toContain("<h1>库存明细</h1>");
  expect(
    screen.queryByRole("radiogroup", { name: "amoeba.workspace.period" }),
  ).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "总览" }));
  expect(await screen.findByRole("region", { name: "核心指标" })).toBeVisible();
  expect(screen.getByRole("radio", { name: "amoeba.dim.m" })).toBeChecked();
  expect(screen.getByRole("navigation")).toHaveTextContent("省公司");
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ dept: 1, dim: "m" }),
  );
});
