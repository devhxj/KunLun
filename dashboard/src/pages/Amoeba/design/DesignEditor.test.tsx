import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DesignVersion,
  TabConfig,
} from "../../../api/modules/amoebaDesign";
import DesignEditor from "./DesignEditor";

const api = vi.hoisted(() => ({
  history: vi.fn(),
  save: vi.fn(),
  publish: vi.fn(),
  editFrame: vi.fn(),
}));
vi.mock("../../../api/modules/amoebaDesign", () => ({ amoebaDesignApi: api }));
vi.mock("../../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "Asia/Shanghai",
}));
vi.mock("./DesignExpertPanel", () => ({
  default: ({
    draftId,
    onDraftCreated,
  }: {
    draftId?: string;
    onDraftCreated: (draft: DesignVersion) => void;
  }) => (
    <>
      <input aria-label="expertDraft" />
      <output aria-label="expertDraftId">{draftId}</output>
      <button
        onClick={() => onDraftCreated({ ...draft, id: draftId ?? draft.id })}
      >
        Submit expert draft
      </button>
    </>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: "zh-CN" },
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key.replace("amoeba.designEditor.", ""),
  }),
}));

const config: TabConfig = {
  template: "finance",
  heading: "折扣",
  metrics: [],
  blocks: ["gross", "discounts"],
};
const live: DesignVersion = {
  id: "live",
  target: "finance",
  name: "基线",
  published: true,
  config,
  base_version_id: null,
  created_at: 100,
  created_by: null,
};
const draft: DesignVersion = {
  ...live,
  id: "draft-id",
  name: "图表更新",
  published: false,
  base_version_id: "live",
  config: { ...config, chartStyle: "bars" },
};

const finance = { id: "finance", name: "财务", enabled: true };
const energy = { id: "energy", name: "新能源", enabled: false };
const energyLive: DesignVersion = {
  ...live,
  id: "energy-live",
  target: energy.id,
  config: { ...config, template: "energy", heading: "新能源基准" },
};

function show(url: string, target = "finance", editableTabs = [finance]) {
  const onPreview = vi.fn();
  const onPublished = vi.fn();
  const onClose = vi.fn();
  const onDraftTargetChange = vi.fn();
  render(
    <MemoryRouter initialEntries={[url]}>
      <DesignEditor
        target={target}
        name="财务"
        editableTabs={editableTabs}
        onDraftTargetChange={onDraftTargetChange}
        onPreview={onPreview}
        onPublished={onPublished}
        onClose={onClose}
      />
    </MemoryRouter>,
  );
  return { onPreview, onPublished, onClose, onDraftTargetChange };
}
const click = (name: string) =>
  fireEvent.click(
    within(
      screen.queryByRole("group", { name: "toolbar" }) ?? document.body,
    ).queryByRole("button", { name, exact: true }) ??
      screen.getByRole("button", { name, exact: true }),
  );

async function choose(name: string, option: string) {
  fireEvent.mouseDown(screen.getByRole("combobox", { name }));
  fireEvent.click(
    await screen.findByText(option, {
      selector: ".ant-select-item-option-content",
    }),
  );
}

describe("DesignEditor", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.history.mockResolvedValue({
      active_id: live.id,
      versions: [draft, live],
    });
  });

  it("locks the old draft as soon as navigation selects another draft of the same tab", async () => {
    const second = { ...draft, id: "draft-two" };
    api.history.mockResolvedValueOnce({
      active_id: live.id,
      versions: [draft, live],
    });
    let finish!: (result: {
      active_id: string;
      versions: DesignVersion[];
    }) => void;
    api.history.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    function NavigateDraft() {
      const navigate = useNavigate();
      return (
        <button onClick={() => navigate("/?design=finance&draft=draft-two")}>
          Next draft
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={["/?design=finance&draft=draft-id"]}>
        <NavigateDraft />
        <DesignEditor
          target="finance"
          name="Finance"
          onPreview={vi.fn()}
          onPublished={vi.fn()}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByLabelText("expertDraftId")).toHaveTextContent(
      draft.id,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next draft" }));
    expect(screen.queryByLabelText("expertDraftId")).toBeNull();
    expect(screen.queryByRole("button", { name: "publish" })).toBeNull();
    await act(async () =>
      finish({ active_id: live.id, versions: [second, live] }),
    );
    expect(await screen.findByLabelText("expertDraftId")).toHaveTextContent(
      second.id,
    );
  });

  it("keeps the editor closed when an earlier draft creation finishes", async () => {
    let finish!: (result: DesignVersion) => void;
    api.save.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const navigateDraft = vi.fn();
    const view = render(
      <MemoryRouter>
        <DesignEditor
          target="finance"
          name="Finance"
          onDraftTargetChange={navigateDraft}
          onPreview={vi.fn()}
          onPublished={vi.fn()}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "newDraft" }));
    const modal = await screen.findByRole("dialog", { name: "newDraftTitle" });
    fireEvent.change(within(modal).getByLabelText("draftName"), {
      target: { value: "New draft" },
    });
    fireEvent.click(within(modal).getByRole("button", { name: "create" }));
    expect(api.save).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => finish(draft));
    expect(navigateDraft).not.toHaveBeenCalled();
  });

  it("publishes only the previewed draft revision and sends its generation guard", async () => {
    const edited = {
      ...draft,
      revision: 3,
      base_generation: 7,
      base_active_id: live.id,
    };
    api.history.mockResolvedValue({
      active_id: live.id,
      publication_generation: 7,
      versions: [edited, live],
    });
    api.publish.mockResolvedValue({ ...edited, published: true });
    const props: ComponentProps<typeof DesignEditor> = {
      target: "finance",
      name: "Finance",
      onPreview: vi.fn(),
      onPublished: vi.fn(),
      onClose: vi.fn(),
    };
    const ui = (revision: number) => (
      <MemoryRouter initialEntries={["/?design=finance&draft=draft-id"]}>
        <DesignEditor {...props} rendered={{ versionId: draft.id, revision }} />
      </MemoryRouter>
    );
    const view = render(ui(2));
    expect(
      await screen.findByRole("button", { name: "publish" }),
    ).toBeDisabled();
    view.rerender(ui(3));
    click("publish");
    fireEvent.click(
      within(
        await screen.findByRole("dialog", { name: "confirmTitle" }),
      ).getByRole("button", { name: "confirm" }),
    );
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith(
        "finance",
        draft.id,
        live.id,
        false,
        edited.config,
        {
          expected_revision: 3,
          expected_generation: 7,
          operation_id: expect.any(String),
        },
      ),
    );
  });

  it("applies frame form changes to the selected revision of the same frame draft", async () => {
    const original = {
      ...live,
      target: "frame",
      id: "frame-published",
      config: {
        title: "湖北销售三级看板",
        accent: "#c8102e",
        density: "comfortable" as const,
      },
    };
    const pending = {
      ...original,
      id: "frame-draft",
      name: "Frame draft",
      base_version_id: original.id,
      revision: 2,
      published: false,
    };
    api.history.mockResolvedValue({
      active_id: original.id,
      versions: [pending, original],
    });
    api.editFrame.mockResolvedValue({
      ...pending,
      revision: 3,
      config: { ...pending.config, density: "compact" },
    });
    show("/?design=frame&draft=frame-draft", "frame");
    expect(await screen.findByLabelText("expertDraftId")).toHaveTextContent(
      "frame-draft",
    );
    click("viewConfig");
    await choose("density", "compact");
    click("apply");
    await waitFor(() =>
      expect(api.editFrame).toHaveBeenCalledWith(
        "frame-draft",
        2,
        expect.any(String),
        { ...pending.config, density: "compact" },
      ),
    );
    expect(api.save).not.toHaveBeenCalled();
  });

  it("keeps the baseline locked and only offers draft creation and history", async () => {
    const { onClose, onPreview } = show("/?design=finance");
    expect(await screen.findByText("locked")).toBeInTheDocument();
    const toolbar = screen.getByRole("group", { name: "toolbar" });
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.textContent)
        .sort(),
    ).toEqual(["newDraft", "short.history"]);
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
    expect(onPreview).toHaveBeenLastCalledWith(null);
    const close = screen.getByRole("button", { name: "close" });
    expect(close.textContent).toBe("");
    click("close");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the tab locked when draft creation is canceled or fails", async () => {
    show("/?design=finance");
    await screen.findByText("locked");
    click("newDraft");
    const modal = await screen.findByRole("dialog", { name: "newDraftTitle" });
    expect(within(modal).queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.change(within(modal).getByLabelText("draftName"), {
      target: { value: "财务草稿" },
    });
    click("cancel");
    expect(api.save).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
    api.save.mockRejectedValue(new Error("Failed to save draft"));
    click("newDraft");
    fireEvent.change(screen.getByLabelText("draftName"), {
      target: { value: "财务草稿" },
    });
    click("create");
    expect(await screen.findByText("Failed to save draft")).toBeInTheDocument();
    expect(api.save).toHaveBeenCalledWith(
      "finance",
      "财务草稿",
      live.config,
      live.id,
    );
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
  });

  it("loads the chosen tab's baseline only on submission and hands off the saved draft", async () => {
    const { onDraftTargetChange } = show("/?design=finance", "finance", [
      finance,
      energy,
    ]);
    await screen.findByText("locked");
    click("newDraft");
    const modal = await screen.findByRole("dialog", { name: "newDraftTitle" });
    expect(within(modal).getByText(finance.name)).toBeInTheDocument();
    await choose(
      "chooseDraftTab",
      energy.name + " · amoeba.designHost.inactiveLabel",
    );
    fireEvent.change(within(modal).getByLabelText("draftName"), {
      target: { value: "新能源草稿" },
    });
    const saved = {
      ...energyLive,
      id: "energy-draft",
      published: false,
      base_version_id: energyLive.id,
    };
    api.history.mockResolvedValueOnce({
      active_id: energyLive.id,
      versions: [energyLive],
    });
    api.save.mockResolvedValueOnce(saved);
    click("create");
    await waitFor(() =>
      expect(onDraftTargetChange).toHaveBeenCalledWith(saved),
    );
    expect(api.history.mock.calls).toEqual([["finance"], ["energy"]]);
    expect(api.save).toHaveBeenCalledWith(
      energy.id,
      "新能源草稿",
      energyLive.config,
      energyLive.id,
    );
  });

  it("keeps the current target on cross-tab cancel and save failure", async () => {
    const { onDraftTargetChange } = show("/?design=finance", "finance", [
      finance,
      energy,
    ]);
    await screen.findByText("locked");
    click("newDraft");
    await choose(
      "chooseDraftTab",
      energy.name + " · amoeba.designHost.inactiveLabel",
    );
    click("cancel");
    expect(api.history.mock.calls).toEqual([["finance"]]);
    expect(api.save).not.toHaveBeenCalled();
    click("newDraft");
    await choose(
      "chooseDraftTab",
      energy.name + " · amoeba.designHost.inactiveLabel",
    );
    fireEvent.change(screen.getByLabelText("draftName"), {
      target: { value: "新能源草稿" },
    });
    api.history.mockResolvedValueOnce({
      active_id: energyLive.id,
      versions: [energyLive],
    });
    api.save.mockRejectedValueOnce(new Error("Failed cross-tab save"));
    click("create");
    expect(
      await screen.findByText("Failed cross-tab save"),
    ).toBeInTheDocument();
    expect(onDraftTargetChange).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
  });

  it("unlocks the expert after saving a named draft and locks again after confirmed publish", async () => {
    const { onPreview, onPublished } = show("/?design=finance");
    await screen.findByText("locked");
    const saved = {
      ...draft,
      id: "new-draft",
      name: "财务草稿",
      config: live.config,
    };
    api.save.mockResolvedValue(saved);
    click("newDraft");
    const modal = await screen.findByRole("dialog", { name: "newDraftTitle" });
    fireEvent.change(within(modal).getByLabelText("draftName"), {
      target: { value: saved.name },
    });
    click("create");
    await screen.findByLabelText("expertDraft");
    expect(api.save).toHaveBeenCalledWith(
      "finance",
      saved.name,
      live.config,
      live.id,
    );
    expect(screen.getByLabelText("expertDraftId")).toHaveTextContent(saved.id);
    expect(onPreview).toHaveBeenLastCalledWith(live.config);
    click("Submit expert draft");
    expect(onPreview).toHaveBeenLastCalledWith(draft.config);
    for (const name of ["preview", "stopPreview", "save", "viewConfig"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    api.publish.mockResolvedValue({ ...draft, id: saved.id, published: true });
    click("publish");
    expect(api.publish).not.toHaveBeenCalled();
    const confirmation = await screen.findByRole("dialog", {
      name: "confirmTitle",
    });
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "confirm" }),
    );
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce());
    expect(api.publish).toHaveBeenCalledWith(
      "finance",
      saved.id,
      live.id,
      false,
      draft.config,
    );
    expect(await screen.findByText("locked")).toBeInTheDocument();
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
    expect(onPreview).toHaveBeenLastCalledWith(null);
  });

  it("requires confirmation and preserves edits through a publish conflict until the designer rebases", async () => {
    const { onPublished } = show("/?design=finance&draft=draft-id");
    expect(await screen.findByLabelText("expertDraftId")).toHaveTextContent(
      draft.id,
    );
    await screen.findByRole("button", { name: "publish" });
    api.publish.mockRejectedValueOnce(
      new Error(
        'Request failed: 409 Conflict - {"error":{"code":"AMOEBA_DESIGN_CONFLICT"}}',
      ),
    );
    click("publish");
    expect(api.publish).not.toHaveBeenCalled();
    const confirmation = await screen.findByRole("dialog", {
      name: "confirmTitle",
    });
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "confirm" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("conflict");
    expect(api.publish).toHaveBeenCalledWith(
      "finance",
      "draft-id",
      "live",
      false,
      draft.config,
    );
    expect(onPublished).not.toHaveBeenCalled();
    const next = {
      ...live,
      id: "new-live",
      config: { ...config, heading: "其他人发布" },
    };
    const mergedConfig = { ...draft.config, heading: next.config.heading };
    api.history.mockResolvedValueOnce({
      active_id: next.id,
      versions: [next, draft, live],
    });
    api.save.mockResolvedValue({
      ...draft,
      id: "rebased",
      config: mergedConfig,
      base_version_id: next.id,
    });
    click("rebase");
    await waitFor(() =>
      expect(screen.getByLabelText("expertDraftId")).toHaveTextContent(
        "rebased",
      ),
    );
    expect(
      screen.queryByRole("button", { name: "save" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "publish" }),
    ).toBeEnabled();
    expect(api.save).toHaveBeenCalledWith(
      "finance",
      draft.name,
      mergedConfig,
      next.id,
    );
    api.publish.mockResolvedValue({
      ...draft,
      id: "rebased",
      base_version_id: next.id,
      published: true,
    });
    click("publish");
    const retry = await screen.findByRole("dialog", { name: "confirmTitle" });
    fireEvent.click(within(retry).getByRole("button", { name: "confirm" }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce());
    expect(api.publish).toHaveBeenLastCalledWith(
      "finance",
      "rebased",
      next.id,
      false,
      mergedConfig,
    );
  });

  it("applies frame configuration changes, preserves canceled edits and expert input, then replaces Save with Publish", async () => {
    const frame: DesignVersion = {
      ...live,
      id: "frame-live",
      target: "frame",
      config: { title: "看板", accent: "#c8102e", density: "comfortable" },
    };
    api.history.mockResolvedValue({ active_id: frame.id, versions: [frame] });
    const { onPreview } = show("/?design=frame", "frame");
    await screen.findByText("locked");
    click("viewConfig");
    const editor = await screen.findByRole("dialog", { name: "viewConfig" });
    fireEvent.change(within(editor).getByLabelText("title"), {
      target: { value: "Canceled" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "preview" }));
    expect(onPreview).toHaveBeenLastCalledWith({
      ...frame.config,
      title: "Canceled",
    });
    click("common.back");
    expect(screen.getByLabelText("title")).toHaveValue("Canceled");
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "Another preview" },
    });
    click("preview");
    expect(onPreview).toHaveBeenLastCalledWith({
      ...frame.config,
      title: "Another preview",
    });
    click("cancel");
    expect(onPreview).toHaveBeenLastCalledWith(null);
    click("viewConfig");
    expect(await screen.findByLabelText("title")).toHaveValue("看板");
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "经营" },
    });
    fireEvent.change(screen.getByLabelText("versionName"), {
      target: { value: "简化标题" },
    });
    click("preview");
    click("apply");
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
    const edited = { ...frame.config, title: "经营" };
    expect(onPreview).toHaveBeenLastCalledWith(edited);
    expect(
      screen.queryByRole("button", { name: "preview" }),
    ).not.toBeInTheDocument();
    click("viewConfig");
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "临时标题" },
    });
    click("preview");
    click("cancel");
    expect(onPreview).toHaveBeenLastCalledWith(edited);
    expect(api.save).not.toHaveBeenCalled();
    expect(api.publish).not.toHaveBeenCalled();
    api.save.mockResolvedValue({
      ...frame,
      id: "frame-draft",
      name: "简化标题",
      published: false,
      config: edited,
      base_version_id: frame.id,
    });
    click("save");
    expect(
      await screen.findByRole("button", { name: "publish" }),
    ).toBeEnabled();
    expect(api.save).toHaveBeenCalledWith(
      "frame",
      "简化标题",
      edited,
      frame.id,
    );
    expect(
      screen.queryByRole("button", { name: "saved" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "save" }),
    ).not.toBeInTheDocument();
  });

  it("previews frame controls and hides the design after authorization is revoked on save", async () => {
    const frame = {
      ...live,
      id: "frame-live",
      target: "frame",
      config: {
        title: "看板",
        accent: "#c8102e",
        density: "comfortable" as const,
      },
    };
    api.history.mockResolvedValue({ active_id: frame.id, versions: [frame] });
    const { onPreview } = show("/?design=frame", "frame");
    await screen.findByRole("button", { name: "viewConfig" });
    click("viewConfig");
    await screen.findByLabelText("title");
    await choose("density", "compact");
    await choose("headerStyle", "tinted");
    fireEvent.change(screen.getByLabelText("versionName"), {
      target: { value: "紧凑页眉" },
    });
    click("preview");
    expect(onPreview).toHaveBeenLastCalledWith({
      ...frame.config,
      density: "compact",
      headerStyle: "tinted",
    });
    click("apply");
    api.save.mockRejectedValue(
      new Error(
        'Request failed: 403 Forbidden - {"error":{"code":"FORBIDDEN"}}',
      ),
    );
    click("save");
    await screen.findByRole("alert");
    expect(api.save).toHaveBeenCalledWith(
      "frame",
      "紧凑页眉",
      { ...frame.config, density: "compact", headerStyle: "tinted" },
      frame.id,
    );
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(screen.queryByLabelText("title")).toBeNull();
  });

  it("allows rollback only for an earlier published version of the current target", async () => {
    const earlier = {
      ...live,
      id: "earlier",
      name: "较早发布",
      config: { ...config, heading: "历史折扣" },
    };
    api.history.mockResolvedValue({
      active_id: live.id,
      versions: [draft, live, earlier],
    });
    const { onPublished, onPreview } = show("/?design=finance&draft=oil-draft");
    expect(await screen.findByRole("alert")).toHaveTextContent("draftMissing");
    expect(onPreview).toHaveBeenLastCalledWith(null);
    click("history");
    const versions = await screen.findByRole("dialog", { name: "history" });
    fireEvent.click(
      within(within(versions).getAllByRole("listitem")[0]).getByRole("button", {
        name: "continueDraft",
      }),
    );
    expect(onPreview).toHaveBeenLastCalledWith(draft.config);
    expect(screen.getByLabelText("expertDraftId")).toHaveTextContent(draft.id);
    expect(screen.getByRole("button", { name: "publish" })).toBeEnabled();
    click("history");
    const reopened = await screen.findByRole("dialog", { name: "history" });
    fireEvent.click(
      within(within(reopened).getAllByRole("listitem")[2]).getByRole("button", {
        name: "viewVersion",
      }),
    );
    expect(screen.queryByLabelText("expertDraft")).not.toBeInTheDocument();
    api.publish.mockResolvedValue(earlier);
    click("history");
    const rollbackHistory = await screen.findByRole("dialog", {
      name: "history",
    });
    fireEvent.click(
      await within(rollbackHistory).findByRole("button", { name: "rollback" }),
    );
    const confirmation = await screen.findByRole("dialog", {
      name: "confirmTitle",
    });
    expect(confirmation).toHaveTextContent("confirmRollback");
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "confirm" }),
    );
    await waitFor(() => expect(onPublished).toHaveBeenCalledOnce());
    expect(api.publish).toHaveBeenCalledWith(
      "finance",
      earlier.id,
      live.id,
      true,
    );
  });
});
