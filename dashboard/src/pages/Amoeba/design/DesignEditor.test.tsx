import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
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
}));
vi.mock("../../../api/modules/amoebaDesign", () => ({ amoebaDesignApi: api }));
vi.mock("../../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "Asia/Shanghai",
}));
vi.mock("./DesignExpertPanel", () => ({
  default: ({
    reference,
    draftId,
    onDraftCreated,
  }: {
    draftId?: string;
    onDraftCreated: (draft: DesignVersion) => void;
    reference: { base_version_id: string | null; config: TabConfig };
  }) => (
    <>
      <input aria-label="expertDraft" />
      <output aria-label="expertDraftId">{draftId}</output>
      <button
        onClick={() => onDraftCreated({ ...draft, id: draftId ?? draft.id })}
      >
        Submit expert draft
      </button>
      <output aria-label="expertReference">{JSON.stringify(reference)}</output>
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

  it("keeps the baseline locked and only offers draft creation and history", async () => {
    const { onClose, onPreview } = show("/?design=finance");
    expect(await screen.findByText("locked")).toBeInTheDocument();
    const toolbar = screen.getByRole("group", { name: "toolbar" });
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.textContent)
        .sort(),
    ).toEqual(["history", "newDraft"]);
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
    expect(
      JSON.parse(screen.getByLabelText("expertReference").textContent ?? "{}"),
    ).toEqual({ base_version_id: live.id, config: live.config });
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
    api.history.mockResolvedValueOnce({
      active_id: next.id,
      versions: [next, draft, live],
    });
    api.save.mockResolvedValue({
      ...draft,
      id: "rebased",
      base_version_id: next.id,
    });
    click("rebase");
    await waitFor(() =>
      expect(screen.getByLabelText("expertDraftId")).toHaveTextContent(
        "rebased",
      ),
    );
    expect(
      JSON.parse(screen.getByLabelText("expertReference").textContent ?? "{}"),
    ).toEqual({ base_version_id: next.id, config: draft.config });
    expect(
      screen.queryByRole("button", { name: "save" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "publish" }),
    ).toBeEnabled();
    expect(api.save).toHaveBeenCalledWith(
      "finance",
      draft.name,
      draft.config,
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
      draft.config,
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
    const composer = await screen.findByLabelText("expertDraft");
    fireEvent.change(composer, { target: { value: "Make the title shorter" } });
    click("viewConfig");
    const editor = await screen.findByRole("dialog", { name: "viewConfig" });
    fireEvent.change(within(editor).getByLabelText("title"), {
      target: { value: "Canceled" },
    });
    click("cancel");
    click("viewConfig");
    expect(await screen.findByLabelText("title")).toHaveValue("看板");
    fireEvent.change(screen.getByLabelText("title"), {
      target: { value: "经营" },
    });
    fireEvent.change(screen.getByLabelText("versionName"), {
      target: { value: "简化标题" },
    });
    click("apply");
    expect(screen.getByLabelText("expertDraft")).toBe(composer);
    expect(composer).toHaveValue("Make the title shorter");
    click("preview");
    const edited = { ...frame.config, title: "经营" };
    expect(onPreview).toHaveBeenLastCalledWith(edited);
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
    click("apply");
    click("preview");
    expect(onPreview).toHaveBeenLastCalledWith({
      ...frame.config,
      density: "compact",
      headerStyle: "tinted",
    });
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
