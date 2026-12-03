import "@testing-library/jest-dom/vitest";
import { App } from "antd";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import {
  amoebaVersionsApi,
  type BoardVersion,
} from "../../../api/modules/amoebaVersions";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import BoardHost from "./BoardHost";
import { loadBoardModule } from "./loader";

const { breakpoint } = vi.hoisted(() => ({ breakpoint: { lg: true } }));
vi.mock("antd", async (importOriginal) => {
  const original = await importOriginal<typeof import("antd")>();
  return {
    ...original,
    Grid: { ...original.Grid, useBreakpoint: () => breakpoint },
  };
});
vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock("../../../api/modules/amoebaVersions", () => ({
  amoebaVersionsApi: {
    active: vi.fn(),
    get: vi.fn(),
    list: vi.fn(),
    publish: vi.fn(),
    update: vi.fn(),
  },
}));
vi.mock("../../../hooks/useCurrentUser", () => ({ useCurrentUser: vi.fn() }));
vi.mock("../../../hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
  useResolvedServerTimezone: () => "UTC",
}));
vi.mock("./loader", () => ({ loadBoardModule: vi.fn() }));
vi.mock("../../../components/monaco", () => ({
  default: ({
    value,
    options,
  }: {
    value: string;
    options: { readOnly: boolean };
  }) => (
    <textarea aria-label="source" value={value} readOnly={options.readOnly} />
  ),
}));
vi.mock("./BoardExpertPanel", () => ({
  default: ({ onSubmitted }: { onSubmitted: (id: string) => void }) => (
    <div>
      <input aria-label="maintenance panel" />
      <button onClick={() => onSubmitted("draft")}>Submit draft</button>
    </div>
  ),
}));
vi.mock("../index", () => ({
  default: function Builtin() {
    const [department, setDepartment] = useState("all");
    const [period, setPeriod] = useState("day");
    return (
      <div>
        <h1>Built-in board</h1>
        <button onClick={() => setDepartment("operations")}>
          {department}
        </button>
        <button onClick={() => setPeriod("month")}>{period}</button>
      </div>
    );
  },
}));

const draft: BoardVersion = {
  id: "draft",
  name: "Draft",
  note: "Revised KPIs",
  sdk_version: 1,
  created_at: 1733000000,
  created_by: 9,
  source: "export default () => null;",
  source_sha256: "a".repeat(64),
  archived: false,
};
const activeVersion = {
  ...draft,
  id: "live",
  name: "Live",
  source_sha256: "b".repeat(64),
};
const otherDraft = {
  ...draft,
  id: "later",
  name: "Later",
  source: "export default () => 'later';",
  source_sha256: "c".repeat(64),
};

function BoardNavigation() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <button onClick={() => navigate("/amoeba?version=builtin")}>
        Open recovery
      </button>
      <button onClick={() => navigate(-1)}>Back</button>
      <output aria-label="Board URL">{location.search}</output>
    </>
  );
}

function setup(
  url = "/amoeba",
  role = "admin",
  permissions: string[] = ["amoeba"],
) {
  vi.mocked(useCurrentUser).mockReturnValue({
    id: 42,
    username: "user",
    role,
    permissions,
    display_name: null,
    locale: "en",
  });
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App>
        <BoardNavigation />
        <BoardHost />
      </App>
    </MemoryRouter>,
  );
}

function button(label: string) {
  return screen.getByRole("button", { name: "amoeba.versions." + label });
}

async function switchInManager(name: string) {
  fireEvent.click(button("manage"));
  const manager = await screen.findByRole("dialog", {
    name: "amoeba.versions.manage",
  });
  const row = (await within(manager).findByText(name)).closest("li")!;
  fireEvent.click(
    within(row).getByRole("button", { name: "amoeba.versions.switchVersion" }),
  );
}

beforeEach(() => {
  Object.values(amoebaVersionsApi).forEach((method) =>
    vi.mocked(method).mockReset(),
  );
  vi.mocked(loadBoardModule).mockReset();
  breakpoint.lg = true;
  vi.mocked(amoebaVersionsApi.list).mockResolvedValue({
    versions: [draft, otherDraft, activeVersion],
    active_id: null,
  });
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({ version: null });
  vi.mocked(amoebaVersionsApi.get).mockResolvedValue(draft);
  vi.mocked(loadBoardModule).mockResolvedValue({
    default: () => <h1>Compiled board</h1>,
  });
});

it("ignores a draft deep link for viewers and only loads the published module", async () => {
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
    version: activeVersion,
  });
  setup("/amoeba?version=draft", "user");
  await screen.findByRole("heading", { name: "Compiled board" });
  expect(loadBoardModule).toHaveBeenCalledExactlyOnceWith(
    activeVersion.source,
    1,
    activeVersion.source_sha256,
  );
  expect(amoebaVersionsApi.get).not.toHaveBeenCalled();
  expect(amoebaVersionsApi.list).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "amoeba.versions.edit" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "maintenance panel" }),
  ).not.toBeInTheDocument();
});

it("opens the maintenance panel and keeps the board usable when the version list is unavailable", async () => {
  vi.mocked(amoebaVersionsApi.list).mockRejectedValue(
    new Error("List unavailable"),
  );
  setup();
  await screen.findByRole("heading", { name: "Built-in board" });
  fireEvent.click(button("edit"));
  expect(
    await screen.findByRole("textbox", { name: "maintenance panel" }),
  ).toBeInTheDocument();
  expect(amoebaVersionsApi.list).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "all" }));
  expect(
    screen.getByRole("button", { name: "operations" }),
  ).toBeInTheDocument();
  expect(button("manage")).toBeEnabled();
});

it("reviews a draft deep link without executing code and runs it only on request", async () => {
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
    version: activeVersion,
  });
  setup("/amoeba?version=draft");
  const source = await screen.findByRole("textbox", { name: "source" });
  expect(source).toHaveValue(draft.source);
  expect(source).toHaveAttribute("readonly");
  expect(screen.getByText(draft.source_sha256)).toBeInTheDocument();
  expect(loadBoardModule).not.toHaveBeenCalled();
  fireEvent.click(button("runPreview"));
  await screen.findByRole("heading", { name: "Compiled board" });
  expect(loadBoardModule).toHaveBeenCalledExactlyOnceWith(
    draft.source,
    1,
    draft.source_sha256,
  );
  expect(amoebaVersionsApi.publish).not.toHaveBeenCalled();
});

it("keeps the board and expert mounted when a submitted draft opens for review", async () => {
  setup();
  await screen.findByRole("heading", { name: "Built-in board" });
  fireEvent.click(button("edit"));
  const expert = await screen.findByRole("textbox", {
    name: "maintenance panel",
  });
  fireEvent.change(expert, { target: { value: "Conversation draft" } });
  fireEvent.click(screen.getByRole("button", { name: "all" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit draft" }));
  await screen.findByRole("textbox", { name: "source" });
  expect(expert).toHaveValue("Conversation draft");
  expect(
    screen.getByRole("button", { name: "operations", hidden: true }),
  ).toBeInTheDocument();
  expect(loadBoardModule).not.toHaveBeenCalled();
  expect(amoebaVersionsApi.publish).not.toHaveBeenCalled();
});

it("preserves department and period when entering and leaving edit mode by keyboard", async () => {
  const user = userEvent.setup();
  setup();
  await screen.findByRole("heading", { name: "Built-in board" });
  await user.click(screen.getByRole("button", { name: "all" }));
  await user.click(screen.getByRole("button", { name: "day" }));
  button("edit").focus();
  await user.keyboard("{Enter}");
  expect(button("exitEdit")).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(button("edit")).toHaveFocus();
  expect(
    screen.getByRole("button", { name: "operations" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "month" })).toBeInTheDocument();
});

it("restores the builtin board through the recovery link without evaluating published code", async () => {
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
    version: activeVersion,
  });
  vi.mocked(amoebaVersionsApi.list).mockResolvedValue({
    versions: [activeVersion],
    active_id: activeVersion.id,
  });
  vi.mocked(amoebaVersionsApi.publish).mockResolvedValue({ version: null });
  setup("/amoeba?version=builtin");
  await screen.findByRole("heading", { name: "Built-in board" });
  expect(loadBoardModule).not.toHaveBeenCalled();
  await waitFor(() => expect(button("setDefault")).toBeEnabled());
  fireEvent.click(button("setDefault"));
  const confirm = await screen.findByRole("dialog", {
    name: "amoeba.versions.setDefault",
  });
  expect(amoebaVersionsApi.publish).not.toHaveBeenCalled();
  fireEvent.click(
    within(confirm).getByRole("button", { name: "amoeba.versions.setDefault" }),
  );
  expect(amoebaVersionsApi.publish).toHaveBeenCalledExactlyOnceWith(null);
});

it("discards an older review response after a second selection", async () => {
  let resolveDraft!: (version: BoardVersion) => void;
  vi.mocked(amoebaVersionsApi.get).mockImplementation((id) =>
    id === draft.id
      ? new Promise((resolve) => {
          resolveDraft = resolve;
        })
      : Promise.resolve(otherDraft),
  );
  setup("/amoeba?version=draft");
  await screen.findByRole("textbox", { name: "maintenance panel" });
  const pending = await screen.findByRole("dialog", {
    name: "amoeba.versions.viewSource",
  });
  fireEvent.click(within(pending).getByRole("button", { name: /close/i }));
  await switchInManager(otherDraft.name);
  expect(screen.getByLabelText("Board URL")).toHaveTextContent(
    "?version=later",
  );
  expect(await screen.findByRole("textbox", { name: "source" })).toHaveValue(
    otherDraft.source,
  );
  await act(async () => resolveDraft(draft));
  expect(screen.getByRole("textbox", { name: "source" })).toHaveValue(
    otherDraft.source,
  );
  expect(loadBoardModule).not.toHaveBeenCalled();
});

it.each([
  [
    "compile",
    () => vi.mocked(loadBoardModule).mockRejectedValue(new Error("bad syntax")),
  ],
  [
    "render",
    () =>
      vi.mocked(loadBoardModule).mockResolvedValue({
        default: () => {
          throw new Error("render failed");
        },
      }),
  ],
])(
  "falls back to builtin if the published module fails to %s",
  async (_stage, fail) => {
    vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
      version: activeVersion,
    });
    fail();
    setup("/amoeba", "user");
    await screen.findByRole("heading", { name: "Built-in board" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "amoeba.versions.fallback",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      /bad syntax|render failed/,
    );
  },
);

it.each(["Unauthorized", "Request failed: 403 Forbidden"])(
  "stops rendering on authentication or access error %s",
  async (error) => {
    vi.mocked(amoebaVersionsApi.active).mockRejectedValue(new Error(error));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "amoeba.versions.accessDenied",
    );
    expect(
      screen.queryByRole("heading", { name: "Built-in board" }),
    ).not.toBeInTheDocument();
    expect(loadBoardModule).not.toHaveBeenCalled();
  },
);

it("closes stale source on recovery navigation and opens only source on back", async () => {
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
    version: activeVersion,
  });
  setup("/amoeba?version=draft");
  await screen.findByRole("textbox", { name: "source" });
  fireEvent.click(screen.getByText("Open recovery"));
  await waitFor(() =>
    expect(
      screen.queryByRole("textbox", { name: "source" }),
    ).not.toBeInTheDocument(),
  );
  expect(
    screen.getByRole("heading", { name: "Built-in board" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByText("Back"));
  expect(await screen.findByRole("textbox", { name: "source" })).toHaveValue(
    draft.source,
  );
  expect(loadBoardModule).not.toHaveBeenCalled();
});

it("returns from a narrow expert panel to the same board and restores focus", async () => {
  breakpoint.lg = false;
  setup();
  await screen.findByRole("heading", { name: "Built-in board" });
  fireEvent.click(screen.getByRole("button", { name: "all" }));
  fireEvent.click(button("edit"));
  const panelClose = button("returnToBoard");
  expect(panelClose).toHaveFocus();
  const expert = await screen.findByRole("textbox", {
    name: "maintenance panel",
  });
  fireEvent.change(expert, { target: { value: "In-progress prompt" } });
  fireEvent.click(panelClose);
  expect(button("expertLabel")).toHaveFocus();
  expect(
    screen.queryByRole("textbox", { name: "maintenance panel" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "operations" }),
  ).toBeInTheDocument();
  fireEvent.click(button("expertLabel"));
  expect(screen.getByRole("textbox", { name: "maintenance panel" })).toBe(
    expert,
  );
  expect(expert).toHaveValue("In-progress prompt");
});

it("disables custom activation when dynamic execution is blocked and keeps rollback available", async () => {
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
    version: activeVersion,
  });
  vi.mocked(amoebaVersionsApi.list).mockResolvedValue({
    versions: [draft, activeVersion],
    active_id: activeVersion.id,
  });
  vi.mocked(loadBoardModule).mockRejectedValue(new EvalError("blocked"));
  setup();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "amoeba.versions.cspBlocked",
  );
  fireEvent.click(button("edit"));
  await waitFor(() => expect(amoebaVersionsApi.list).toHaveBeenCalled());
  await switchInManager(draft.name);
  await screen.findByRole("textbox", { name: "source" });
  expect(button("runPreview")).toBeDisabled();
  expect(button("setDefault")).toBeDisabled();
  const review = screen
    .getByRole("textbox", { name: "source" })
    .closest<HTMLElement>("[role=dialog]")!;
  fireEvent.click(within(review).getByRole("button", { name: /close/i }));
  await switchInManager("amoeba.versions.builtin");
  expect(button("setDefault")).toBeEnabled();
});

it("publishes the selected draft only after showing immutable metadata for confirmation", async () => {
  vi.mocked(amoebaVersionsApi.publish).mockResolvedValue({ version: draft });
  setup("/amoeba?version=draft");
  await screen.findByRole("textbox", { name: "source" });
  await waitFor(() => expect(button("runPreview")).toBeEnabled());
  fireEvent.click(button("runPreview"));
  await screen.findByRole("heading", { name: "Compiled board" });
  fireEvent.click(button("setDefault"));
  const confirm = await screen.findByRole("dialog", {
    name: "amoeba.versions.setDefault",
  });
  expect(within(confirm).getByText(draft.name)).toBeInTheDocument();
  expect(within(confirm).getByText(draft.note)).toBeInTheDocument();
  expect(within(confirm).getByText(draft.source_sha256)).toBeInTheDocument();
  expect(
    within(confirm).getByText(String(draft.created_by)),
  ).toBeInTheDocument();
  expect(amoebaVersionsApi.publish).not.toHaveBeenCalled();
  fireEvent.click(
    within(confirm).getByRole("button", { name: "amoeba.versions.setDefault" }),
  );
  expect(amoebaVersionsApi.publish).toHaveBeenCalledExactlyOnceWith(draft.id);
  await waitFor(() => expect(button("setDefault")).toBeDisabled());
});

it("protects the default version from archiving and updates the archived draft row", async () => {
  vi.mocked(amoebaVersionsApi.active).mockResolvedValue({
    version: activeVersion,
  });
  const list = {
    versions: [draft, activeVersion],
    active_id: activeVersion.id,
  };
  vi.mocked(amoebaVersionsApi.list)
    .mockResolvedValueOnce(list)
    .mockResolvedValue({
      ...list,
      versions: [{ ...draft, archived: true }, activeVersion],
    });
  vi.mocked(amoebaVersionsApi.update).mockResolvedValue({
    ...draft,
    archived: true,
  });
  setup("/amoeba?version=builtin");
  fireEvent.click(button("manage"));
  const manager = await screen.findByRole("dialog", {
    name: "amoeba.versions.manage",
  });
  const activeRow = (
    await within(manager).findByText(activeVersion.name)
  ).closest("li")!;
  const draftRow = within(manager).getByText(draft.name).closest("li")!;
  expect(
    within(activeRow).getByRole("button", { name: "amoeba.versions.archive" }),
  ).toBeDisabled();
  fireEvent.click(
    within(draftRow).getByRole("button", { name: "amoeba.versions.archive" }),
  );
  const confirm = await screen
    .findByText("amoeba.versions.confirmArchive")
    .then((copy) => copy.closest<HTMLElement>('[role="dialog"]')!);
  expect(amoebaVersionsApi.update).not.toHaveBeenCalled();
  fireEvent.click(
    within(confirm).getByRole("button", { name: "amoeba.versions.archive" }),
  );
  expect(amoebaVersionsApi.update).toHaveBeenCalledExactlyOnceWith(draft.id, {
    archived: true,
  });
  expect(
    await within(draftRow).findByText("amoeba.versions.archived"),
  ).toBeInTheDocument();
  expect(
    within(draftRow).getByRole("button", {
      name: "amoeba.versions.switchVersion",
    }),
  ).toBeDisabled();
});

it.each(["v2", "v3"])("previews %s and restores V1", async (family) => {
  const preset = {
    ...draft,
    id: `${family}-${draft.source_sha256.slice(0, 24)}`,
    name: family === "v3" ? "V3 · 经营驾驶舱" : "V2 · 四级经营看板",
    created_by: null,
  };
  vi.mocked(amoebaVersionsApi.list).mockResolvedValue({
    versions: [preset],
    active_id: null,
  });
  vi.mocked(amoebaVersionsApi.get).mockResolvedValue(preset);
  setup("/amoeba", "user", ["amoeba_edit"]);
  await screen.findByRole("heading", { name: "Built-in board" });
  fireEvent.click(button("edit"));
  const toolbar = screen.getByRole("group", {
    name: "amoeba.versions.manage",
  });
  for (const action of within(toolbar).getAllByRole("button")) {
    expect(action).toHaveAccessibleName();
    expect(action.textContent).toBe("");
    expect(action.querySelector("svg")).toBeInTheDocument();
  }
  expect(within(toolbar).queryByRole("combobox")).toBeNull();
  expect(within(toolbar).getByText("amoeba.versions.viewing")).toBeVisible();
  fireEvent.click(button("manage"));
  const openManager = () =>
    screen.findByRole("dialog", { name: "amoeba.versions.manage" });
  const row = await within(await openManager()).findByText(preset.name);
  fireEvent.click(
    within(row.closest("li")!).getByRole("button", {
      name: "amoeba.versions.switchVersion",
    }),
  );
  await screen.findByRole("heading", { name: "Compiled board" });
  expect(amoebaVersionsApi.get).toHaveBeenCalledExactlyOnceWith(preset.id);
  expect(loadBoardModule).toHaveBeenCalledExactlyOnceWith(
    preset.source,
    1,
    preset.source_sha256,
  );
  expect(button("setDefault")).toBeEnabled();
  fireEvent.click(button("manage"));
  const manager = await openManager();
  const v1 = await within(manager).findByText("amoeba.versions.builtin");
  expect(
    within(manager).queryByRole("button", {
      name: "amoeba.versions.expert.newVersion",
    }),
  ).toBeNull();
  const currentRow = within(manager).getByText(preset.name).closest("li")!;
  expect(
    within(v1.closest("li")!).getByText("amoeba.versions.active"),
  ).toBeInTheDocument();
  expect(
    within(currentRow).getByRole("button", {
      name: "amoeba.versions.currentlyViewing",
    }),
  ).toBeDisabled();
  fireEvent.click(
    within(currentRow).getByRole("button", {
      name: "amoeba.versions.setDefault",
    }),
  );
  const confirmation = (
    await screen.findByText("amoeba.versions.publishWarning")
  ).closest<HTMLElement>('[role="dialog"]')!;
  expect(within(confirmation).getByText(preset.name)).toBeInTheDocument();
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "common.cancel" }),
  );
  fireEvent.click(button("manage"));
  const builtin = within(await openManager())
    .getByText("amoeba.versions.builtin")
    .closest("li")!;
  fireEvent.click(
    within(builtin).getByRole("button", {
      name: "amoeba.versions.switchVersion",
    }),
  );
  await screen.findByRole("heading", { name: "Built-in board" });
  expect(screen.getByLabelText("Board URL")).toHaveTextContent(
    "?version=builtin",
  );
  expect(amoebaVersionsApi.publish).not.toHaveBeenCalled();
});

it.each([
  { ...draft, id: `v3-${draft.source_sha256.slice(0, 24)}` },
  { ...draft, created_by: null },
  { ...draft, created_by: null, id: `v3-${"f".repeat(24)}` },
])("reviews non-preset $id by $created_by", async (candidate) => {
  vi.mocked(amoebaVersionsApi.list).mockResolvedValue({
    versions: [
      candidate,
      { ...otherDraft, archived: true },
      { ...activeVersion, sdk_version: 99 },
    ],
    active_id: null,
  });
  vi.mocked(amoebaVersionsApi.get).mockResolvedValue(candidate);
  setup();
  await screen.findByRole("heading", { name: "Built-in board" });
  fireEvent.click(button("edit"));
  fireEvent.click(button("manage"));
  const manager = await screen.findByRole("dialog", {
    name: "amoeba.versions.manage",
  });
  const switchButton = (name: string) =>
    within(within(manager).getByText(name).closest("li")!).getByRole("button", {
      name: "amoeba.versions.switchVersion",
    });
  await within(manager).findByText(otherDraft.name);
  expect(switchButton(otherDraft.name)).toBeDisabled();
  expect(switchButton(activeVersion.name)).toBeDisabled();
  fireEvent.click(switchButton(candidate.name));
  expect(await screen.findByRole("textbox", { name: "source" })).toHaveValue(
    candidate.source,
  );
  expect(loadBoardModule).not.toHaveBeenCalled();
});

it("blocks draft publication before preview and after a failed preview", async () => {
  vi.mocked(loadBoardModule).mockRejectedValue(new Error("invalid board"));
  setup("/amoeba?version=draft");
  await screen.findByRole("textbox", { name: "source" });
  expect(button("setDefault")).toBeDisabled();
  fireEvent.click(button("runPreview"));
  expect(await screen.findByText("invalid board")).toBeInTheDocument();
  expect(button("setDefault")).toBeDisabled();
  expect(amoebaVersionsApi.publish).not.toHaveBeenCalled();
});
