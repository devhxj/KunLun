import type { ReactNode } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import {
  amoebaDesignApi,
  type DesignManifest,
  type DesignVersion,
  type TabConfig,
} from "../../../api/modules/amoebaDesign";
import type { V3BoardDesign } from "../versions/BoardV3";
import BoardEntry from "./BoardEntry";

vi.mock("ahooks", async (original) => ({
  ...(await original<typeof import("ahooks")>()),
  useSize: () => ({ width: 1200, height: 800 }),
}));
vi.mock("../BoardPeriod", () => ({
  BoardPeriodProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../versions/BoardV3", () => ({
  default: ({ design }: { design: V3BoardDesign }) => {
    const tab = design.tabs.find((row) => row.id === design.tabId);
    return (
      <>
        <h1>{design.frame?.title}</h1>
        <output aria-label="page">
          {tab?.name} {tab?.config?.heading}
        </output>
        <output aria-label="binding version">
          {[
            tab?.versionMode ?? "published",
            tab?.versionId,
            tab?.revision,
          ].join(":")}
        </output>
        {design.tabs
          .filter((row) => row.enabled)
          .map((row) => (
            <button key={row.id} onClick={() => design.onTabChange(row.id)}>
              {row.name}
            </button>
          ))}
      </>
    );
  },
}));
vi.mock("./DesignEditor", () => ({
  default: ({
    name,
    onPreview,
    targetActions,
    editableTabs,
    onDraftTargetChange,
  }: {
    name: string;
    onPreview: (config: TabConfig, version?: DesignVersion) => void;
    targetActions?: ReactNode;
    editableTabs?: { id: string; name: string; enabled: boolean }[];
    onDraftTargetChange?: (draft: DesignVersion) => void;
  }) => (
    <>
      {targetActions}
      {editableTabs?.map((tab) => (
        <button
          key={tab.id}
          onClick={() =>
            onDraftTargetChange?.({
              id: "draft-" + tab.id,
              target: tab.id,
              name: "New draft",
              published: false,
              config: {
                template: "finance",
                heading: "New draft",
                metrics: [],
                blocks: [],
              },
              base_version_id: "v3-" + tab.id,
              created_at: 0,
              created_by: null,
            })
          }
        >
          Create draft for {tab.name}
        </button>
      ))}
      <button
        onClick={() =>
          onPreview({
            template: "finance",
            heading: "My draft",
            metrics: [],
            blocks: ["trend"],
          })
        }
      >
        {name} preview
      </button>
      <button
        onClick={() => {
          const config: TabConfig = {
            template: "finance",
            heading: "Historical preview",
            metrics: [],
            blocks: ["trend"],
          };
          onPreview(config, {
            id: "prior-finance",
            target: "finance",
            name: "Prior",
            published: true,
            config,
            revision: 4,
            base_version_id: null,
            created_at: 0,
            created_by: null,
          });
        }}
      >
        Historical version
      </button>
    </>
  ),
}));
vi.mock("./TabManagement", () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Tab management">
      <button onClick={onClose}>Close management</button>
    </div>
  ),
}));

const frame: DesignManifest["frame"] = {
  title: "V3",
  accent: "#c8102e",
  density: "comfortable",
};
function tab(
  id: string,
  name: string,
  enabled: boolean,
  can_edit: boolean,
): DesignManifest["tabs"][number] {
  return {
    id,
    name,
    enabled,
    can_view: true,
    view_scope: "all",
    can_edit,
    active_version_id: "v3-" + id,
    config: {
      template: "finance",
      heading: "Published",
      metrics: [],
      blocks: ["trend"],
    },
  };
}
function setup(path: string) {
  function Url() {
    return <output aria-label="url">{useLocation().search}</output>;
  }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Url />
      <BoardEntry />
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(amoebaDesignApi, "manifest").mockResolvedValue({
    frame,
    frame_version_id: "v3-frame",
    can_design_frame: false,
    can_manage_tabs: false,
    tabs: [
      tab("core", "Overview", true, false),
      tab("finance", "Finance", true, true),
    ],
  });
});

it("queries the active revision as published and a prior publication in history mode", async () => {
  const manifest = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...manifest,
    tabs: manifest.tabs.map((tab) =>
      tab.id === "finance" ? { ...tab, active_revision: 9 } : tab,
    ),
  });
  setup("/amoeba?design=finance");
  fireEvent.click(
    await screen.findByRole("button", { name: "Historical version" }),
  );
  expect(screen.getByLabelText("binding version")).toHaveTextContent(
    "history:prior-finance:4",
  );
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  fireEvent.click(screen.getByRole("button", { name: "Finance" }));
  expect(screen.getByLabelText("binding version")).toHaveTextContent(
    "published:v3-finance:9",
  );
});

it.each(["", "?version=old-v3", "?legacy=1", "?layout=design"])(
  "renders the V3 board for the default path and legacy query %s",
  async (query) => {
    setup("/amoeba" + query);
    expect(await screen.findByRole("heading", { name: "V3" })).toBeVisible();
    expect(screen.getByLabelText("page")).toHaveTextContent(
      "Overview Published",
    );
  },
);

it("lets the tab design expert choose an editable board before opening the workspace", async () => {
  const manifest = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...manifest,
    tabs: [...manifest.tabs, tab("oil", "Oil", true, true)],
  });
  setup("/amoeba?edit=tabs");

  const picker = await screen.findByRole(
    "dialog",
    { name: "amoeba.designHost.chooseBoard" },
    { timeout: 5000 },
  );
  expect(within(picker).queryByRole("button", { name: "Overview" })).toBeNull();
  expect(
    screen.queryByRole("complementary", { name: "amoeba.designHost.designer" }),
  ).toBeNull();
  expect(within(picker).getByRole("button", { name: "Finance" })).toBeEnabled();
  fireEvent.click(within(picker).getByRole("button", { name: "Oil" }));
  expect(
    await screen.findByRole(
      "button",
      { name: "Oil preview" },
      { timeout: 5000 },
    ),
  ).toBeEnabled();
  expect(screen.getByLabelText("url")).toHaveTextContent("design=oil");
  expect(screen.getByLabelText("url")).not.toHaveTextContent("edit=tabs");
});

it("keeps the tab design workspace closed when there are no editable boards", async () => {
  const manifest = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...manifest,
    tabs: [tab("core", "Overview", true, false)],
  });
  setup("/amoeba?edit=tabs");

  const picker = await screen.findByRole(
    "dialog",
    { name: "amoeba.designHost.chooseBoard" },
    { timeout: 5000 },
  );
  expect(within(picker).getByRole("alert")).toHaveTextContent(
    "amoeba.designHost.denied",
  );
  expect(
    screen.queryByRole("complementary", { name: "amoeba.designHost.designer" }),
  ).toBeNull();
});

it.each(["frame", "finance"])(
  "resizes the %s design panel with its keyboard divider",
  async (target) => {
    const manifest = await amoebaDesignApi.manifest();
    vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
      ...manifest,
      can_design_frame: true,
    });
    setup(`/amoeba?design=${target}`);
    const handle = await screen.findByRole(
      "separator",
      { name: "amoeba.designHost.resizePanel" },
      { timeout: 4000 },
    );
    const panel = screen.getByRole("complementary", {
      name: "amoeba.designHost.designer",
    });
    expect(handle.getAttribute("aria-controls")).toBe(panel.id);
    expect(handle).toHaveAttribute("aria-valuemin", "600");
    expect(panel.style.getPropertyValue("--amoeba-panel-width")).toBe("600px");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(panel.style.getPropertyValue("--amoeba-panel-width")).toBe("624px");
    const editor = await screen.findByRole("button", { name: / preview$/ });
    fireEvent.click(
      screen.getByRole("button", { name: "amoeba.designHost.collapsePanel" }),
    );
    expect(panel).toHaveAttribute("data-collapsed", "true");
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "amoeba.designHost.expandPanel" }),
    );
    expect(screen.getByRole("button", { name: / preview$/ })).toBe(editor);
    expect(panel.style.getPropertyValue("--amoeba-panel-width")).toBe("624px");
    const reopened = screen.getByRole("separator");
    fireEvent.keyDown(reopened, { key: "End" });
    expect(reopened).toHaveAttribute("aria-valuenow", "780");
    fireEvent.keyDown(reopened, { key: "Home" });
    fireEvent.keyDown(reopened, { key: "ArrowRight" });
    expect(panel.style.getPropertyValue("--amoeba-panel-width")).toBe("600px");
  },
);
it("resizes from the arrow or separator and folds only on a click", async () => {
  setup("/amoeba?design=finance");
  const arrow = await screen.findByRole("button", {
    name: "amoeba.designHost.collapsePanel",
  });
  const separator = screen.getByRole("separator");
  const panel = screen.getByRole("complementary");
  const rect = panel.getBoundingClientRect();
  const panelWidth = () =>
    Number.parseInt(panel.style.getPropertyValue("--amoeba-panel-width"), 10);
  vi.spyOn(panel, "getBoundingClientRect").mockImplementation(() => ({
    ...rect,
    width: panelWidth(),
  }));

  function drag(handle: HTMLElement, from: number, to: number) {
    for (const [type, x] of [
      ["pointerdown", from],
      ["pointermove", to],
      ["pointerup", to],
    ] as const) {
      fireEvent(handle, new MouseEvent(type, { bubbles: true, clientX: x }));
    }
    fireEvent.click(handle, { detail: 1, clientX: to });
  }

  drag(arrow, 800, 715);
  expect(panelWidth()).toBe(685);
  expect(arrow).toHaveAttribute("aria-expanded", "true");
  drag(separator, 715, 800);
  expect(panelWidth()).toBe(600);
  drag(arrow, 800, 850);
  expect(panelWidth()).toBe(600);
  expect(arrow).toHaveAttribute("aria-expanded", "true");
  drag(arrow, 800, 798);
  expect(arrow).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(arrow, { detail: 0 });
  expect(arrow).toHaveAttribute("aria-expanded", "true");
  expect(panelWidth()).toBe(600);
});

it("replaces a disabled tab deep link and stays on its replacement after re-enabling", async () => {
  const first = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValueOnce({
    ...first,
    tabs: [first.tabs[0], { ...first.tabs[1], enabled: false }],
  });
  setup("/amoeba?layout=design&tab=finance");
  await waitFor(() =>
    expect(screen.getByLabelText("url")).toHaveTextContent("tab=core"),
  );
  fireEvent.focus(window);
  await screen.findByRole("button", { name: "Finance" });
  expect(screen.getByLabelText("page")).toHaveTextContent("Overview Published");
});
it("isolates a tab preview when navigating to another published tab", async () => {
  setup("/amoeba?layout=design&design=finance&tab=finance");
  fireEvent.click(
    await screen.findByRole("button", { name: "Finance preview" }),
  );
  expect(screen.getByLabelText("page")).toHaveTextContent("Finance My draft");
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  await waitFor(() =>
    expect(screen.getByLabelText("page")).toHaveTextContent(
      "Overview Published",
    ),
  );
  expect(screen.queryByText("Finance preview")).not.toBeInTheDocument();
  expect(screen.getByLabelText("url")).not.toHaveTextContent("design=finance");
});
it("denies a direct design link outside the editor's grants", async () => {
  setup("/amoeba?design=core");
  expect(
    await screen.findByText("amoeba.designHost.denied"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(screen.getByLabelText("page")).toHaveTextContent("Overview Published");
});

it("clears the editor and page content when the last accessible design tab is revoked", async () => {
  const manifest = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...manifest,
    tabs: [tab("finance", "Finance", false, true)],
  });
  setup("/amoeba?tab=finance&design=finance");
  fireEvent.click(
    await screen.findByRole("button", { name: "Finance preview" }),
  );
  expect(screen.getByLabelText("page")).toHaveTextContent("Finance My draft");

  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...manifest,
    tabs: [{ ...tab("finance", "Finance", true, false), can_view: false }],
  });
  fireEvent.focus(window);
  expect(
    await screen.findByText("amoeba.designHost.denied"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(screen.getByLabelText("page")).not.toHaveTextContent("Finance");
  await waitFor(() =>
    expect(screen.getByLabelText("url")).not.toHaveTextContent("tab=finance"),
  );

  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...manifest,
    tabs: [tab("finance", "Finance", true, true)],
  });
  fireEvent.focus(window);
  await waitFor(() =>
    expect(screen.getByLabelText("page")).toHaveTextContent(
      "Finance Published",
    ),
  );
});

it("opens the only editable tab from a different page without a menu", async () => {
  setup("/amoeba?tab=core");
  const actions = await screen.findByRole("group", {
    name: "amoeba.designHost.designActions",
  });
  expect(screen.getByLabelText("page")).toHaveTextContent("Overview Published");
  fireEvent.click(
    within(actions).getByRole("button", {
      name: "amoeba.designHost.editBoard",
    }),
  );
  expect(
    await screen.findByRole("button", { name: "Finance preview" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("url")).toHaveTextContent("design=finance");
  expect(screen.getByLabelText("url")).toHaveTextContent("tab=finance");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "amoeba.designHost.designActions" }),
  ).not.toBeInTheDocument();
});

it("opens the current editable board and follows an authorized cross-tab draft", async () => {
  const first = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...first,
    tabs: [
      ...first.tabs.map((tab) => ({ ...tab, can_edit: true })),
      tab("energy", "Energy", false, true),
      tab("oil", "Oil", false, false),
    ],
  });
  setup("/amoeba?tab=finance");
  fireEvent.click(
    await screen.findByRole("button", { name: "amoeba.designHost.editBoard" }),
  );
  const pane = await screen.findByRole("complementary");
  expect(
    await within(pane).findByRole("button", { name: "Finance preview" }),
  ).toBeVisible();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    within(pane).queryByRole("button", {
      name: "amoeba.designHost.switchBoard",
    }),
  ).not.toBeInTheDocument();
  expect(
    within(pane).getByRole("button", { name: "Create draft for Finance" }),
  ).toBeVisible();
  expect(
    within(pane).getByRole("button", { name: "Create draft for Overview" }),
  ).toBeVisible();
  expect(
    within(pane).queryByRole("button", { name: "Create draft for Oil" }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    within(pane).getByRole("button", { name: "Create draft for Energy" }),
  );
  expect(
    await screen.findByRole("button", { name: "Energy preview" }),
  ).toBeInTheDocument();
  const params = new URLSearchParams(
    screen.getByLabelText("url").textContent ?? "",
  );
  expect(params.get("design")).toBe("energy");
  expect(params.get("tab")).toBe("energy");
  expect(params.get("draft")).toBe("draft-energy");
  expect(screen.getByLabelText("page")).toHaveTextContent("Energy Published");
});

it("opens the frame assistant on the first click and launches management from its toolbar", async () => {
  const first = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...first,
    can_design_frame: true,
    can_manage_tabs: true,
  });
  setup("/amoeba");
  fireEvent.click(
    await screen.findByRole("button", { name: "amoeba.designHost.frame" }),
  );
  const pane = await screen.findByRole("complementary");
  const editor = await within(pane).findByRole("button", { name: / preview$/ });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(
    within(pane).getByRole("button", { name: "amoeba.designHost.manage" }),
  );
  const manager = await screen.findByRole("dialog", { name: "Tab management" });
  fireEvent.click(
    within(manager).getByRole("button", { name: "Close management" }),
  );
  expect(within(pane).getByRole("button", { name: / preview$/ })).toBe(editor);
});

it("opens only manual management for a catalog-only user", async () => {
  const first = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...first,
    can_manage_tabs: true,
    tabs: first.tabs.map((tab) => ({ ...tab, can_edit: false })),
  });
  setup("/amoeba");
  fireEvent.click(
    await screen.findByRole("button", { name: "amoeba.designHost.frame" }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Tab management" }),
  ).toBeVisible();
  expect(screen.queryByRole("complementary")).toBeNull();
  expect(screen.getByLabelText("url")).not.toHaveTextContent("design=frame");
});

it("hides the floating actions when the viewer has no design or management grants", async () => {
  const first = await amoebaDesignApi.manifest();
  vi.mocked(amoebaDesignApi.manifest).mockResolvedValue({
    ...first,
    tabs: first.tabs.map((row) => ({ ...row, can_edit: false })),
  });
  setup("/amoeba?tab=core");
  expect(await screen.findByText("Overview Published")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "amoeba.designHost.editBoard" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "amoeba.designHost.designActions" }),
  ).not.toBeInTheDocument();
});
