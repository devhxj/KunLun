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
import { afterEach, expect, it, vi } from "vitest";
import {
  amoebaApi,
  type AmoebaBusinessUnit,
  type AmoebaMetricCard,
  type AmoebaOverview,
} from "../../../api/modules/amoeba";
import { BoardPeriodProvider, useBoardPeriod } from "../BoardPeriod";
import * as designBindings from "../../../api/modules/amoebaDesignBindings";
import { ApiResponseError } from "../../../api/responseError";
import type { BindingResult } from "../../../api/modules/amoebaDesignBindings";
import BoardV3, {
  BoardFrameContent,
  type BoardFrameAction,
  type BoardFrameSnapshot,
  type V3BoardDesign,
} from "./BoardV3";

const frame = vi.hoisted(() => ({ render: vi.fn(), renderContent: false }));
vi.mock("../design/frame/BoardContentFrame", () => ({
  BoardContentFrame: (props: {
    snapshot: BoardFrameSnapshot;
    onAction: (action: BoardFrameAction) => void;
    onRendered: (versionId: string, revision: number) => void;
    printRequest: number;
  }) => {
    frame.render(props);
    if (frame.renderContent) return <BoardFrameContent {...props} />;
    return (
      <button
        onClick={() =>
          props.onRendered(props.snapshot.versionId, props.snapshot.revision)
        }
      >
        iframe ready
      </button>
    );
  },
}));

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

afterEach(() => {
  frame.renderContent = false;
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
  visibleUnits: readonly AmoebaBusinessUnit[] = units,
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  vi.spyOn(amoebaApi, "hierarchy").mockResolvedValue([...visibleUnits]);
  vi.spyOn(amoebaApi, "tree").mockResolvedValue({
    departments: [...visibleUnits],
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
        {board ?? <BoardV3 />}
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

function ComposedBoard({
  tabs,
  onAccessRevoked,
  onPreviewPending,
  onPreviewRendered,
  onPreviewError,
}: Pick<
  V3BoardDesign,
  | "tabs"
  | "onAccessRevoked"
  | "onPreviewPending"
  | "onPreviewRendered"
  | "onPreviewError"
>) {
  const [tabId, setTabId] = useState("core");
  return (
    <BoardV3
      design={{
        tabs,
        tabId,
        onTabChange: setTabId,
        onAccessRevoked,
        onPreviewPending,
        onPreviewRendered,
        onPreviewError,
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

it("opens registered chapters in registration order and keeps unregistered chapters reachable from the body", async () => {
  const chapters = [
    { id: "extra", title: "补充章节", components: [] },
    { id: "details", title: "交易明细", components: [] },
    { id: "summary", title: "交易概览", components: [] },
  ];
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard
      tabs={[
        {
          ...overviewTab,
          versionId: "version",
          config: {
            template: "custom",
            schemaVersion: 1,
            chapters,
            topNavChapterIds: ["summary", "details"],
          },
        },
        financeTab,
      ]}
    />,
  );

  const trigger = screen.getByRole("combobox", { name: "切换看板章节" });
  expect(trigger.tagName).toBe("SELECT");
  expect(trigger.parentElement).toBe(
    screen.getByRole("tab", { name: overviewTab.name }).parentElement,
  );
  expect(trigger).toHaveValue("summary");
  expect(screen.getByRole("tab", { name: overviewTab.name })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const before = frame.render.mock.lastCall?.[0].snapshot as BoardFrameSnapshot;
  expect(before.activeChapterId).toBe("summary");

  const options = within(trigger).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual([
    "交易概览",
    "交易明细",
  ]);
  fireEvent.change(trigger, { target: { value: "details" } });
  expect(trigger).toHaveValue("details");
  const current = frame.render.mock.lastCall?.[0]
    .snapshot as BoardFrameSnapshot;
  expect(current.activeChapterId).toBe("details");
  expect(current.asof).toBe(before.asof);
  expect(current.scope).toEqual(before.scope);

  const onAction = vi.fn();
  render(<BoardFrameContent snapshot={current} onAction={onAction} embedded />);
  const nav = screen.getByRole("navigation", { name: "看板章节" });
  expect(within(nav).getAllByRole("button")).toHaveLength(1);
  fireEvent.click(within(nav).getByRole("button", { name: "补充章节" }));
  expect(onAction).toHaveBeenCalledWith({ type: "chapter", id: "extra" });

  fireEvent.click(screen.getByRole("tab", { name: financeTab.name }));
  expect(screen.queryByRole("combobox", { name: "切换看板章节" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: overviewTab.name }));
  expect(screen.getByRole("combobox", { name: "切换看板章节" })).toHaveValue(
    "summary",
  );
});

it("uses the only registered chapter as the direct tab entry", async () => {
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard
      tabs={[
        {
          ...overviewTab,
          versionId: "version",
          config: {
            template: "custom",
            schemaVersion: 1,
            chapters: [
              { id: "extra", title: "补充章节", components: [] },
              { id: "summary", title: "交易概览", components: [] },
            ],
            topNavChapterIds: ["summary"],
          },
        },
      ]}
    />,
  );
  expect(screen.queryByRole("combobox", { name: "切换看板章节" })).toBeNull();
  expect(frame.render.mock.lastCall?.[0].snapshot.activeChapterId).toBe(
    "summary",
  );
  act(
    () =>
      frame.render.mock.lastCall?.[0].onAction({
        type: "chapter",
        id: "extra",
      }),
  );
  expect(frame.render.mock.lastCall?.[0].snapshot.activeChapterId).toBe(
    "extra",
  );
  fireEvent.click(screen.getByRole("tab", { name: overviewTab.name }));
  expect(frame.render.mock.lastCall?.[0].snapshot.activeChapterId).toBe(
    "summary",
  );
});

it.each([
  {
    topic: "oil",
    tabName: "油品",
    chapters: [
      ["overview", "经营综述"],
      ["sales", "销售分析"],
      ["budget", "预算分析"],
      ["discount", "折扣分析"],
      ["customers", "客户分析"],
      ["operations", "运营分析"],
      ["benchmark", "对标分析"],
    ],
    overviewHeading: "省公司 · 经营要点",
    menuTarget: "预算分析",
    menuHeading: "预算分析",
    moduleTarget: "销售分析",
  },
  {
    topic: "energy",
    tabName: "新能源",
    chapters: [
      ["overview", "经营综述"],
      ["assets", "设备与站数"],
      ["charging-volume", "充电量分析"],
      ["service-fees", "服务费分析"],
      ["discount-profit", "折扣与毛利"],
    ],
    overviewHeading: "新能源业务 · 经营综述",
    menuTarget: "设备与站数",
    menuHeading: "设备与站数 · 明细",
    moduleTarget: "充电量分析",
  },
])(
  "opens the default $topic report and switches chapters from the tab menu and a module card",
  async ({
    topic,
    tabName,
    chapters,
    overviewHeading,
    menuTarget,
    menuHeading,
    moduleTarget,
  }) => {
    frame.renderContent = true;
    const { overview } = await openBoard(
      undefined,
      undefined,
      <ComposedBoard
        tabs={[
          { ...overviewTab, config: { template: "custom" } },
          {
            id: topic,
            name: tabName,
            enabled: true,
            versionId: `v3-${topic}`,
            config: {
              template: topic,
              schemaVersion: 1,
              chapters: chapters.map(([id, title]) => ({
                id,
                title,
                components: [
                  {
                    kind: "businessReport",
                    reportSection: id,
                    id: `report-${id}`,
                    title: "",
                    width: "full",
                  },
                ],
              })),
              topNavChapterIds: chapters.map(([id]) => id),
            },
          },
        ]}
      />,
    );

    const tab = screen.getByRole("tab", { name: tabName });
    await act(async () => {
      fireEvent.click(tab);
    });
    const badge = within(screen.getByRole("tablist")).getByText(
      "amoeba.workspace.tabInUse",
    );
    expect(badge).toBeVisible();
    expect(tab.parentElement).toContainElement(badge);
    expect(
      await screen.findByRole("heading", { name: overviewHeading }),
    ).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "经营专题" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "看板章节" })).toBeNull();
    expect(overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "business", dept: 1, dim: "d" }),
    );

    const trigger = screen.getByRole("combobox", { name: "切换看板章节" });
    expect(trigger.tagName).toBe("SELECT");
    expect(trigger.parentElement).toBe(tab.parentElement);
    expect(trigger).toHaveValue("overview");
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: new RegExp(`^${moduleTarget}`) }),
      );
    });
    expect(
      within(trigger).getByRole("option", {
        name: moduleTarget,
        selected: true,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: moduleTarget }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: overviewHeading })).toBeNull();
    expect(tab).toHaveAttribute("aria-selected", "true");

    expect(
      within(trigger)
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(chapters.map(([, title]) => title));
    await act(async () => {
      fireEvent.change(trigger, {
        target: {
          value: chapters.find(([, title]) => title === menuTarget)?.[0],
        },
      });
    });
    expect(
      within(trigger).getByRole("option", { name: menuTarget, selected: true }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: menuHeading }),
    ).toBeVisible();
  },
  30_000,
);

it("renders the designed sections in order and refreshes real bindings with the reporting day", async () => {
  const tabs: V3BoardDesign["tabs"] = [
    {
      ...overviewTab,
      config: {
        ...overviewTab.config,
        sections: [
          { title: "销量读数", kind: "kpis", metrics: ["oil", "kwh"] },
          {
            title: "折扣明细",
            kind: "table",
            metrics: ["dis1"],
            width: "half",
          },
          { title: "油品走势", kind: "trend", metrics: ["oil"], width: "half" },
        ],
      },
    },
  ];
  const { overview } = await openBoard(
    undefined,
    (response, asof) => ({
      ...response,
      metrics: {
        ...response.metrics,
        oil: metric("oil", "油品销量", asof === "2026-11-29" ? 42 : 0),
      },
    }),
    <ComposedBoard tabs={tabs} />,
  );
  const sales = within(await screen.findByRole("region", { name: "销量读数" }));
  expect(overview).toHaveBeenCalledWith(
    expect.objectContaining({ source: "mcp" }),
  );
  expect(sales.getByRole("button", { name: /油品销量/ })).toHaveTextContent(
    /0\s*吨/,
  );
  expect(sales.getByRole("button", { name: /充电量/ })).toHaveTextContent("—");
  expect(sales.queryByText("示例")).toBeNull();
  const ledger = screen.getByRole("table", { name: "折扣明细" });
  expect(
    within(ledger).getByRole("rowheader", { name: /折扣项目1/ }),
  ).toBeVisible();
  expect(
    ledger.compareDocumentPosition(
      screen.getByRole("heading", { name: "油品走势" }),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "运营小结" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "手选 11 月 29 日" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /油品销量/ })).toHaveTextContent(
      /42\s*吨/,
    ),
  );
});

it("uses stable business IDs for overview drilldown and renders finance block order and chart style", async () => {
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[financeTab, overviewTab]} />,
  );
  expect(screen.getByRole("heading", { name: "销售驾驶舱" })).toBeVisible();
  const [finance, overview] = screen.getAllByRole("tab");
  expect(finance).toHaveAccessibleName("财务与折扣");
  expect(overview).toHaveAccessibleName("全省经营");
  expect(finance).toHaveTextContent("🧾");
  expect(overview).toHaveTextContent("📊");
  const badge = "amoeba.workspace.tabInUse";
  expect(within(overview).getByText(badge)).toBeVisible();
  expect(within(finance).queryByText(badge)).toBeNull();
  const kpis = within(screen.getByRole("region", { name: "核心指标" }));
  fireEvent.click(kpis.getByRole("button", { name: /折扣总额/ }));
  const discount = await screen.findByRole("table", { name: "九项折扣构成" });
  const trend = screen.getByRole("heading", { name: "近七日走势 · 折扣总额" });
  expect(
    screen.getByRole("tab", { name: "财务与折扣", selected: true }),
  ).toBeVisible();
  expect(within(finance).getByText(badge)).toBeVisible();
  expect(within(overview).queryByText(badge)).toBeNull();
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

it("shows the chosen icon and name on a new empty tab without requesting actuals", async () => {
  const tab = {
    id: "supply",
    name: "库存周转",
    icon: "📦",
    enabled: true,
    config: { template: "custom", heading: "", blocks: [], metrics: [] },
  };
  const { overview } = await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[tab]} />,
  );
  const empty = within(screen.getByRole("region", { name: "库存周转" }));
  expect(empty.getByRole("heading", { name: "库存周转" })).toBeVisible();
  expect(empty.getByText("📦")).toBeVisible();
  expect(empty.getByText(/建设中/)).toBeVisible();
  expect(screen.getByRole("tab", { name: "库存周转" })).toHaveTextContent("📦");
  expect(overview).not.toHaveBeenCalled();
});

it("retries the failed overview from the error card and restores its content", async () => {
  let fail = true;
  await openBoard(undefined, (response) => {
    if (fail) throw new Error("Unavailable");
    return response;
  });
  const alert = within(
    await screen.findByRole("alert", { name: "数据加载失败" }),
  );
  expect(alert.getByRole("heading", { name: "数据加载失败" })).toBeVisible();
  fail = false;
  fireEvent.click(alert.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("region", { name: "核心指标" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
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

it("switches levels and peer stations within the selected branch", async () => {
  const hierarchy: AmoebaBusinessUnit[] = [
    ...units,
    { department_id: 4, parent_id: 1, name: "第二分公司", level: "branch" },
    { department_id: 5, parent_id: 4, name: "东区", level: "area" },
    { department_id: 6, parent_id: 5, name: "东一站", level: "station" },
    { department_id: 7, parent_id: 5, name: "东二站", level: "station" },
  ];
  const { overview } = await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[overviewTab, financeTab]} />,
    hierarchy,
  );
  const levels = within(
    screen.getByRole("group", { name: "amoeba.workspace.organizationLevel" }),
  );
  fireEvent.click(screen.getByRole("tab", { name: "财务与折扣" }));
  fireEvent.click(
    screen.getByRole("button", { name: /amoeba\.workspace\.period ·/ }),
  );
  fireEvent.click(screen.getByRole("radio", { name: "amoeba.dim.m" }));
  fireEvent.click(levels.getByRole("button", { name: "分公司" }));
  const peer = () =>
    screen.getByRole("combobox", { name: "amoeba.workspace.switchPeer" });
  fireEvent.change(peer(), { target: { value: "4" } });
  fireEvent.click(
    levels.getByRole("button", { name: "amoeba.workspace.levels.station" }),
  );
  expect(
    within(peer())
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["东一站", "东二站"]);
  fireEvent.change(peer(), { target: { value: "7" } });
  await waitFor(() =>
    expect(overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ dept: 7, dim: "m" }),
    ),
  );
  expect(screen.getByRole("navigation")).toHaveTextContent(
    "第二分公司东区东二站",
  );
  fireEvent.click(
    levels.getByRole("button", { name: "amoeba.workspace.levels.area" }),
  );
  await waitFor(() =>
    expect(overview).toHaveBeenLastCalledWith(
      expect.objectContaining({ dept: 5, dim: "m" }),
    ),
  );
  expect(
    screen.getByRole("tab", { name: "财务与折扣", selected: true }),
  ).toBeVisible();
});

it("shows only the station level for a single-station viewer", async () => {
  const { overview } = await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[overviewTab]} />,
    [{ ...units[2], parent_id: null }],
  );
  const levels = within(
    screen.getByRole("group", { name: "amoeba.workspace.organizationLevel" }),
  );
  expect(levels.getAllByRole("button")).toHaveLength(1);
  expect(
    levels.getByRole("button", {
      name: "amoeba.workspace.levels.station",
      pressed: true,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("combobox", { name: "amoeba.workspace.switchPeer" }),
  ).toBeNull();
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ dept: 3 }),
  );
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
  const periodButton = { name: /amoeba\.workspace\.period ·/ };
  const periodPanel = { name: "amoeba.workspace.period" };
  expect(screen.queryByRole("radio", { name: "amoeba.dim.m" })).toBeNull();
  fireEvent.click(screen.getByRole("button", periodButton));
  fireEvent.click(
    within(screen.getByRole("dialog", periodPanel)).getByRole("radio", {
      name: "amoeba.dim.m",
    }),
  );
  fireEvent.click(screen.getByRole("tab", { name: "库存盘点" }));
  const frame = await screen.findByTitle("库存盘点");
  expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  expect(frame.getAttribute("srcdoc")).toContain("<h1>库存明细</h1>");
  expect(screen.queryByRole("button", periodButton)).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "总览" }));
  expect(await screen.findByRole("region", { name: "核心指标" })).toBeVisible();
  const restored = screen.getByRole("button", periodButton);
  expect(restored).toHaveTextContent("2026年11月1日 – 30日");
  fireEvent.click(restored);
  const panel = within(screen.getByRole("dialog", periodPanel));
  expect(panel.getByRole("radio", { name: "amoeba.dim.m" })).toBeChecked();
  fireEvent.keyDown(panel.getByRole("radio", { name: "amoeba.dim.m" }), {
    key: "Escape",
  });
  expect(restored).toHaveFocus();
  expect(restored).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("navigation")).toHaveTextContent("省公司");
  expect(overview).toHaveBeenLastCalledWith(
    expect.objectContaining({ dept: 1, dim: "m" }),
  );
});
it("links calendar and detail date selections, keeps table sorting, and drills into a station", () => {
  const date = "2026-11-02";
  const other = "2026-11-01";
  const key = "discount_online";
  const binding: BindingResult = {
    status: "partial",
    reason: null,
    date_from: other,
    date_to: date,
    as_of: date,
    component_id: "calendar",
    dimension: "date",
    rows: [
      { date: other, department_id: null, name: null, values: { [key]: 0 } },
      { date, department_id: null, name: null, values: { [key]: 20 } },
    ],
    metrics: {
      [key]: {
        name: "线上折扣",
        unit: "元",
        aggregation: "sum",
        definition: "模拟折扣",
      },
    },
    reporting_sites: 1,
    expected_sites: 2,
  };
  const snapshot: BoardFrameSnapshot = {
    tabId: "finance",
    versionId: "current",
    revision: 1,
    locale: "zh",
    dim: "m",
    asof: date,
    topic: "finance",
    metricPath: [],
    units: [],
    crumbs: [],
    descendants: [],
    drillTopics: [],
    data: null,
    raw: null,
    employee: { data: [], loading: false, error: null },
    filters: {},
    bindings: {
      calendar: binding,
      details: { ...binding, component_id: "details" },
      stations: {
        ...binding,
        status: "ready",
        dimension: "site",
        component_id: "stations",
        rows: [
          {
            date: null,
            department_id: 27,
            name: "甲站",
            values: { [key]: 20 },
          },
        ],
      },
      missing: "unavailable",
    },
    config: {
      template: "finance",
      schemaVersion: 1,
      chapters: [
        {
          id: "discounts",
          title: "折扣分析",
          components: [
            {
              id: "calendar",
              title: "折扣日历",
              kind: "calendar",
              width: "half",
              metrics: [key],
              binding: { id: "calendar", dimension: "date" },
              emit: { date: "day" },
            },
            {
              id: "details",
              title: "折扣明细",
              kind: "table",
              width: "half",
              metrics: [key],
              binding: {
                id: "details",
                dimension: "date",
                filters: { date: "day" },
              },
              emit: { date: "day" },
            },
            {
              id: "stations",
              title: "站点排名",
              kind: "ranking",
              width: "full",
              metrics: [key],
              binding: { id: "stations", dimension: "site" },
            },
            {
              id: "missing",
              title: "暂未接入",
              kind: "table",
              width: "full",
              metrics: [key],
              binding: { id: "missing", dimension: "date" },
            },
          ],
        },
      ],
    },
  };
  const forwarded = vi.fn();
  function Connected() {
    const [filters, setFilters] = useState(snapshot.filters);
    function handleAction(action: BoardFrameAction) {
      forwarded(action);
      if (action.type === "filter" && action.dimension === "date") {
        setFilters({
          date: action.value == null ? {} : { [action.id]: action.value },
        });
      }
    }
    return (
      <BoardFrameContent
        snapshot={{ ...snapshot, filters }}
        onAction={handleAction}
        embedded
      />
    );
  }
  const view = render(<Connected />);
  const calendar = within(
    view.container.querySelector(
      '[data-component-id="calendar"]',
    ) as HTMLElement,
  );
  const details = within(screen.getByRole("table", { name: "折扣明细" }));
  fireEvent.click(calendar.getByRole("button", { name: date + " 20 元" }));
  expect(details.getByRole("button", { name: date })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(details.getByRole("button", { name: "线上折扣" }));
  expect(
    details.getByRole("columnheader", { name: "线上折扣" }),
  ).toHaveAttribute("aria-sort", "descending");
  expect(details.getAllByRole("row")[1]).toHaveTextContent(date);
  fireEvent.click(details.getByRole("button", { name: other }));
  expect(
    calendar.getByRole("button", { name: other + " 0 元" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    details.getByRole("columnheader", { name: "线上折扣" }),
  ).toHaveAttribute("aria-sort", "descending");
  fireEvent.click(screen.getByRole("button", { name: "甲站" }));
  expect(forwarded).toHaveBeenLastCalledWith({ type: "unit", id: 27 });
  expect(screen.getAllByText(/阿米巴 MCP 部分数据缺失/)).toHaveLength(2);
  expect(screen.getByText("该区块的 MCP 数据不可用。")).toBeInTheDocument();
});

it("isolates a component render failure and retries on a new revision", () => {
  const broken = {
    status: "ready",
    get rows(): BindingResult["rows"] {
      throw new Error("fixture component render failure");
    },
  } as BindingResult;
  const expectedError = vi.spyOn(console, "error").mockImplementation(() => {});
  const onComponentError = vi.fn();
  const onComponentRecovered = vi.fn();
  const snapshot: BoardFrameSnapshot = {
    tabId: "finance",
    versionId: "draft",
    revision: 1,
    locale: "en",
    dim: "d",
    asof: "2026-11-19",
    topic: "finance",
    metricPath: [],
    units: [],
    crumbs: [],
    descendants: [],
    drillTopics: [],
    data: null,
    raw: null,
    employee: { data: [], loading: false, error: null },
    filters: {},
    bindings: { "broken-data": broken },
    config: {
      template: "finance",
      schemaVersion: 1,
      chapters: [
        {
          id: "broken-chapter",
          title: "Discounts",
          components: [
            {
              id: "broken-component",
              title: "Discount trend",
              kind: "trend",
              width: "full",
              metrics: ["dis"],
              binding: { id: "broken-data", dimension: "date" },
            },
            {
              id: "sibling",
              title: "Sibling notice",
              kind: "notice",
              width: "half",
              text: "Still rendered",
            },
          ],
        },
      ],
    },
  };
  const onAction = vi.fn();
  const view = render(
    <BoardFrameContent
      snapshot={snapshot}
      onAction={onAction}
      onComponentError={onComponentError}
      onComponentRecovered={onComponentRecovered}
      embedded
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("broken-component");
  expect(screen.getByText("Still rendered")).toBeVisible();
  expect(onComponentError).toHaveBeenLastCalledWith("broken-component");
  expect(
    screen.getByRole("button", { name: "Retry this section" }),
  ).toBeEnabled();
  view.rerender(
    <BoardFrameContent
      snapshot={{
        ...snapshot,
        revision: 2,
        bindings: { "broken-data": "unavailable" },
      }}
      onAction={onAction}
      onComponentError={onComponentError}
      onComponentRecovered={onComponentRecovered}
      embedded
    />,
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(
    screen.getByText("MCP data is unavailable for this section."),
  ).toBeVisible();
  expect(screen.getByText("Still rendered")).toBeVisible();
  expect(onComponentRecovered).toHaveBeenLastCalledWith("broken-component");
  expectedError.mockRestore();
});
it("requeries only linked bindings and prints after the current iframe is ready", async () => {
  const result: BindingResult = {
    status: "ready",
    reason: null,
    date_from: "2026-11-01",
    date_to: "2026-11-30",
    as_of: "2026-12-01T12:00:00Z",
    component_id: "calendar",
    dimension: "date",
    rows: [
      {
        date: "2026-11-18",
        department_id: null,
        name: null,
        values: { dis: 20 },
      },
    ],
    metrics: {
      dis: {
        name: "Discount",
        unit: "CNY",
        aggregation: "sum",
        definition: "Discount",
      },
    },
    reporting_sites: 1,
    expected_sites: 1,
  };
  const query = vi
    .spyOn(designBindings, "queryDesignBinding")
    .mockResolvedValue(result);
  frame.render.mockClear();
  const tab: V3BoardDesign["tabs"][number] = {
    ...overviewTab,
    versionId: "active-version",
    revision: 8,
    versionMode: "published",
    config: {
      ...overviewTab.config,
      schemaVersion: 1,
      chapters: [
        {
          id: "chapter",
          title: "Discounts",
          components: [
            {
              id: "calendar",
              title: "Discount days",
              kind: "calendar",
              width: "half",
              metrics: ["dis"],
              binding: {
                id: "calendar_data",
                dimension: "date",
                period: "monthToDate",
              },
              emit: { date: "day" },
            },
            {
              id: "details",
              title: "Discount detail",
              kind: "table",
              width: "half",
              metrics: ["dis"],
              binding: {
                id: "details_data",
                dimension: "date",
                period: "monthToDate",
                filters: { date: "day" },
              },
            },
          ],
        },
        {
          id: "additional",
          title: "Additional reports",
          components: [
            {
              id: "secondary",
              title: "Secondary report",
              kind: "table",
              width: "full",
              metrics: ["dis"],
              binding: { id: "secondary_data", dimension: "date" },
            },
          ],
        },
      ],
    },
  };
  const onPreviewPending = vi.fn();
  const onPreviewRendered = vi.fn();
  const onPreviewError = vi.fn();
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard
      tabs={[tab]}
      onPreviewPending={onPreviewPending}
      onPreviewRendered={onPreviewRendered}
      onPreviewError={onPreviewError}
    />,
  );
  await waitFor(() =>
    expect(
      frame.render.mock.lastCall?.[0].snapshot.bindings.details_data,
    ).toEqual(result),
  );
  const first = frame.render.mock.lastCall?.[0];
  const print = screen.getByRole("button", { name: "打印当前视图" });
  expect(print).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "iframe ready" }));
  expect(print).toBeEnabled();
  expect(onPreviewRendered).toHaveBeenCalledWith("active-version", 8);
  onPreviewPending.mockClear();
  fireEvent.click(print);
  expect(frame.render.mock.lastCall?.[0].printRequest).toBe(1);
  expect(first.snapshot.scope.departmentId).toBe(1);
  expect(first.snapshot.timeZone).toBe("UTC");
  expect(first.snapshot.data).toBeNull();
  expect(first.snapshot.raw.metrics).toEqual({});
  expect(
    query.mock.calls.map(([, , id, body]) => [
      id,
      body.mode,
      body.revision,
      body.department_id,
    ]),
  ).toEqual([
    ["calendar_data", "published", 8, 1],
    ["details_data", "published", 8, 1],
  ]);

  act(() =>
    first.onAction({
      type: "filter",
      dimension: "date",
      id: "day",
      value: "2026-11-18",
    }),
  );
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3));
  expect(query).toHaveBeenLastCalledWith(
    "core",
    "active-version",
    "details_data",
    expect.objectContaining({
      filters: { date: "2026-11-18", site: undefined, department: undefined },
    }),
    expect.any(AbortSignal),
  );
  expect(print).toBeDisabled();
  expect(onPreviewPending).toHaveBeenCalled();
  expect(onPreviewRendered).toHaveBeenCalledTimes(1);
  expect(onPreviewError).not.toHaveBeenCalled();
  expect(frame.render.mock.lastCall?.[0].snapshot.revision).toBe(8);
  expect(
    frame.render.mock.lastCall?.[0].snapshot.bindings.calendar_data,
  ).toEqual(result);
  act(
    () => frame.render.mock.lastCall?.[0].onAction({ type: "unit", id: 999 }),
  );
  expect(query).toHaveBeenCalledTimes(3);
  act(() => frame.render.mock.lastCall?.[0].onAction({ type: "unit", id: 3 }));
  await waitFor(() => expect(query).toHaveBeenCalledTimes(5));
  expect(
    query.mock.calls
      .slice(3)
      .map(([, , id, body]) => [id, body.department_id, body.filters?.date]),
  ).toEqual([
    ["calendar_data", 3, undefined],
    ["details_data", 3, undefined],
  ]);
  act(
    () =>
      frame.render.mock.lastCall?.[0].onAction({
        type: "chapter",
        id: "additional",
      }),
  );
  await waitFor(() => expect(query).toHaveBeenCalledTimes(6));
  expect(query.mock.lastCall?.[2]).toBe("secondary_data");
  expect(frame.render.mock.lastCall?.[0].snapshot.activeChapterId).toBe(
    "additional",
  );
  act(
    () =>
      frame.render.mock.lastCall?.[0].onAction({
        type: "chapter",
        id: "chapter",
      }),
  );
  await waitFor(() =>
    expect(frame.render.mock.lastCall?.[0].snapshot.activeChapterId).toBe(
      "chapter",
    ),
  );
  expect(query).toHaveBeenCalledTimes(6);
  fireEvent.click(screen.getByRole("button", { name: "刷新数据" }));
  await waitFor(() => expect(query).toHaveBeenCalledTimes(8));
  expect(query.mock.calls.slice(6).map(([, , id]) => id)).toEqual([
    "calendar_data",
    "details_data",
  ]);
  query.mockRestore();
});

it("limits binding concurrency and invalidates the entire iframe on a rejected binding", async () => {
  const pending: {
    signal: AbortSignal | undefined;
    complete: (value: BindingResult) => void;
    reject: (error: Error) => void;
  }[] = [];
  const query = vi
    .spyOn(designBindings, "queryDesignBinding")
    .mockImplementation(
      (_target, _version, _binding, _body, signal) =>
        new Promise((complete, reject) =>
          pending.push({ signal, complete, reject }),
        ),
    );
  const onAccessRevoked = vi.fn();
  const result: BindingResult = {
    status: "empty",
    reason: null,
    date_from: "2026-11-01",
    date_to: "2026-11-30",
    as_of: "2026-12-01T12:00:00Z",
    component_id: "component-0",
    dimension: "date",
    rows: [],
    metrics: {},
    reporting_sites: 0,
    expected_sites: 1,
  };
  const tab: V3BoardDesign["tabs"][number] = {
    ...overviewTab,
    versionId: "active-version",
    config: {
      ...overviewTab.config,
      schemaVersion: 1,
      chapters: [
        {
          id: "chapter",
          title: "Discounts",
          components: Array.from({ length: 7 }, (_, index) => ({
            id: "component-" + index,
            title: "Report " + index,
            kind: "table",
            width: "full",
            metrics: ["dis"],
            binding: { id: "binding-" + index, dimension: "date" },
          })),
        },
      ],
    },
  };
  await openBoard(
    undefined,
    undefined,
    <ComposedBoard tabs={[tab]} onAccessRevoked={onAccessRevoked} />,
  );
  await waitFor(() => expect(query).toHaveBeenCalledTimes(4));
  await act(async () => pending[0].complete(result));
  expect(query).toHaveBeenCalledTimes(5);
  await act(async () =>
    pending[4].reject(new ApiResponseError(403, null, null)),
  );
  expect(onAccessRevoked).toHaveBeenCalledTimes(1);
  expect(pending.slice(1).every(({ signal }) => signal?.aborted)).toBe(true);
  expect(screen.queryByRole("button", { name: "iframe ready" })).toBeNull();
  await act(async () => pending[2].complete(result));
  expect(screen.queryByRole("button", { name: "iframe ready" })).toBeNull();
  expect(query).toHaveBeenCalledTimes(5);
  query.mockRestore();
});
