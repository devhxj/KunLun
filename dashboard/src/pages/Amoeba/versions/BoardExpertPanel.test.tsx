import { useState } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { BoardVersionMeta } from "@/api/modules/amoebaVersions";
import BoardExpertPanel from "./BoardExpertPanel";

const mocks = vi.hoisted(() => ({
  ensure: vi.fn(),
  list: vi.fn(),
  versions: vi.fn(),
  get: vi.fn(),
  listDirectory: vi.fn(),
  mkdir: vi.fn(),
  write: vi.fn(),
  send: vi.fn(),
  embedded: vi.fn(),
  user: { id: 21, role: "user", permissions: ["amoeba_edit"] },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: translate }),
}));
function translate(key: string, options?: Record<string, string>) {
  if (key.endsWith("Instruction") && options)
    return key + " " + Object.values(options).join(" ");
  return key;
}
vi.mock("../../../hooks/useCurrentUser", () => ({
  useCurrentUser: () => mocks.user,
}));
vi.mock("../../../api/modules/amoebaVersions", () => ({
  amoebaVersionsApi: {
    ensureMaintenanceExpert: mocks.ensure,
    get: mocks.get,
    list: mocks.versions,
  },
}));
vi.mock("../../../api/modules/octopThreads", () => ({
  octopThreadsApi: { list: mocks.list },
}));
vi.mock("../../../api/modules/workspace", () => ({
  workspaceApi: {
    listAgentWorkspaceDirectory: mocks.listDirectory,
    mkdirWorkspaceDir: mocks.mkdir,
    createWorkspaceFile: mocks.write,
  },
}));
vi.mock("../../Chat", () => ({
  BoardEmbeddedChat: (props: {
    agentId: string;
    threadId: string | null;
    onThreadChange: (thread: string) => void;
    prepareSend?: (id: string, text: string) => Promise<string>;
    onTurnFinished: () => void;
    additionalFilePaths?: string[];
    onBoardVersionSubmitted: (id: string) => void;
  }) => {
    mocks.embedded(props);
    return (
      <>
        <p>
          {props.agentId}/{props.threadId ?? "new"}
        </p>
        <button onClick={() => props.onThreadChange("newly-created")}>
          Change conversation
        </button>
        <button
          onClick={async () => {
            const text = "Make the header shorter";
            mocks.send(
              props.prepareSend
                ? await props.prepareSend(
                    props.threadId ?? "newly-created",
                    text,
                  )
                : text,
            );
          }}
        >
          Send chat message
        </button>
        <button onClick={props.onTurnFinished}>Finish turn</button>
        {props.additionalFilePaths?.map((path) => (
          <button
            key={path}
            onClick={() => props.onBoardVersionSubmitted("version-created")}
          >
            {path}
          </button>
        ))}
      </>
    );
  },
}));

const prefix = "amoeba.versions.expert.";
const reference = {
  id: "selected",
  name: "Selected",
  source: "export default function Board() {}",
};
const onSubmitted = vi.fn();
const pinKey = "octop:amoeba:maintenance:21";
const thread = (id: string, overrides: Record<string, unknown> = {}) => ({
  thread_id: id,
  owned: true,
  channel_type: "dashboard",
  last_active: 1,
  ...overrides,
});

type Reference =
  | { id: string; name: string; source: string }
  | { id: null; name: string };
const historical: BoardVersionMeta = {
  id: "older",
  name: "V2 historical",
  sdk_version: 1,
  created_at: 0,
  created_by: null,
  note: "",
  archived: true,
  source_sha256: "digest",
};
function PanelWithToolbar({ view }: { view: Reference }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <MemoryRouter>
      <div role="group" aria-label="Board tools" ref={setSlot} />
      <BoardExpertPanel
        toolbarSlot={slot}
        reference={view}
        onSubmitted={onSubmitted}
      />
    </MemoryRouter>
  );
}

const panel = (view: Reference = reference) => <PanelWithToolbar view={view} />;

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  vi.resetAllMocks();
  mocks.user.id = 21;
  mocks.user.permissions = ["amoeba_edit"];
  mocks.ensure.mockResolvedValue({ agent_id: "keeper" });
  mocks.list.mockResolvedValue([thread("existing")]);
  mocks.versions.mockResolvedValue({ versions: [historical], active_id: null });
  mocks.get.mockResolvedValue({
    ...historical,
    source: "export default () => <h1>Historical board</h1>",
  });
  mocks.listDirectory.mockResolvedValue([]);
  mocks.mkdir.mockResolvedValue({});
  mocks.write.mockResolvedValue({});
});

afterEach(() => vi.unstubAllGlobals());

describe("BoardExpertPanel", () => {
  it("reopens the pinned conversation without the main-chat link or reference checkbox", async () => {
    window.localStorage.setItem(
      pinKey,
      JSON.stringify({ keeper: "board-pin" }),
    );
    mocks.list.mockResolvedValue([
      thread("existing", { is_active: true }),
      thread("board-pin"),
    ]);
    render(panel());
    expect(await screen.findByText("keeper/board-pin")).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith("keeper");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("refreshes the active conversation's draft files from the editor toolbar", async () => {
    render(panel());
    const tools = screen.getByRole("group", { name: "Board tools" });
    const refresh = await within(tools).findByRole("button", {
      name: prefix + "refreshFiles",
    });
    await waitFor(() => expect(mocks.listDirectory).toHaveBeenCalledTimes(1));
    const path = "board-maintenance/existing/new-draft.tsx";
    mocks.listDirectory.mockResolvedValue([{ path }]);
    fireEvent.click(refresh);
    expect(await screen.findByRole("button", { name: path })).toBeVisible();
    expect(mocks.listDirectory).toHaveBeenLastCalledWith(
      "keeper",
      "board-maintenance/existing",
    );
    expect(
      screen.getAllByRole("button", { name: prefix + "refreshFiles" }),
    ).toEqual([refresh]);
  });

  it("chooses the active owned dashboard thread over external and shared chats", async () => {
    mocks.list.mockResolvedValue([
      thread("shared", { owned: false, is_active: true }),
      thread("telegram", { channel_type: "telegram", is_active: true }),
      thread("newer", { last_active: 5 }),
      thread("active", { is_active: true }),
    ]);
    render(panel());
    expect(await screen.findByText("keeper/active")).toBeInTheDocument();
  });

  it("starts with an empty main-chat session and persists subsequent thread changes per account", async () => {
    window.localStorage.setItem(pinKey, JSON.stringify({ keeper: "stale" }));
    mocks.list.mockResolvedValue([]);
    const { rerender } = render(panel());
    expect(await screen.findByText("keeper/new")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: prefix + "refreshFiles" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Change conversation" }),
    );
    expect(await screen.findByText("keeper/newly-created")).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(pinKey) ?? "{}")).toEqual({
      keeper: "newly-created",
    });
    mocks.user.id = 22;
    rerender(panel());
    expect(await screen.findByText("keeper/new")).toBeInTheDocument();
    expect(
      window.localStorage.getItem("octop:amoeba:maintenance:22"),
    ).toBeNull();
  });

  it("provides the displayed and historical sources and a separate draft target in chat without creating a version", async () => {
    const { rerender } = render(panel());
    const send = await screen.findByRole("button", {
      name: "Send chat message",
    });
    expect(
      screen.queryByRole("button", { name: prefix + "createVersion" }),
    ).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(send);
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    expect(mocks.write.mock.calls).toEqual([
      [
        "keeper",
        "board-maintenance/existing/references/older.tsx",
        "export default () => <h1>Historical board</h1>",
      ],
      [
        "keeper",
        "board-maintenance/existing/references/selected.tsx",
        reference.source,
      ],
    ]);
    const prompt = mocks.send.mock.calls[0][0];
    expect(prompt).toContain("Make the header shorter");
    expect(prompt).toContain(
      "board-maintenance/existing/references/selected.tsx",
    );
    expect(prompt).toContain(
      "V2 historical — board-maintenance/existing/references/older.tsx",
    );
    const path = prompt.match(
      /board-maintenance\/existing\/V3-[a-f0-9]{24}\.tsx/,
    )?.[0];
    expect(path).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: prefix + "submitDraft" }),
    ).toBeNull();
    rerender(panel({ id: null, name: "V1" }));
    fireEvent.click(send);
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
    expect(mocks.send.mock.calls[1][0]).toContain(
      prefix + "builtinReferenceInstruction",
    );
    expect(mocks.send.mock.calls[1][0]).toContain(path);
    expect(mocks.write).toHaveBeenCalledTimes(2);
    mocks.listDirectory.mockResolvedValue([{ path }]);
    fireEvent.click(screen.getByRole("button", { name: "Finish turn" }));
    expect(
      await screen.findByRole("button", { name: prefix + "submitDraft" }),
    ).toBeVisible();
  });

  it("continues a previously started draft in its own thread", async () => {
    const path = "board-maintenance/existing/V3-old.tsx";
    window.localStorage.setItem(
      "octop:amoeba:working-drafts:keeper",
      JSON.stringify({ existing: { name: "V3", path, base: "V1" } }),
    );
    mocks.listDirectory.mockResolvedValue([{ path }]);
    render(panel());
    expect(
      await screen.findByRole("button", { name: prefix + "submitDraft" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Send chat message" }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    expect(mocks.send.mock.calls[0][0]).toContain(path);
    expect(mocks.send.mock.calls[0][0]).toContain(
      prefix + "existingBaseInstruction V1",
    );
    expect(mocks.write.mock.calls.some(([, file]) => file === path)).toBe(
      false,
    );
  });

  it("adds saved TSX files to the shared Chat dock and forwards a version submission", async () => {
    const path = "board-maintenance/existing/board.tsx";
    mocks.listDirectory.mockResolvedValue([{ path }, { path: "notes.md" }]);
    render(panel());
    fireEvent.click(await screen.findByRole("button", { name: path }));
    expect(onSubmitted).toHaveBeenCalledExactlyOnceWith("version-created");
    expect(screen.queryByRole("button", { name: "notes.md" })).toBeNull();
    expect(screen.getByText("keeper/existing")).toBeInTheDocument();
  });

  it("retries provisioning without opening Chat until the expert is ready", async () => {
    mocks.ensure.mockRejectedValueOnce(new Error("Expert startup failed"));
    render(panel());
    const retry = await screen.findByRole("button", { name: prefix + "retry" });
    expect(screen.getByText("Expert startup failed")).toBeInTheDocument();
    expect(mocks.embedded).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(await screen.findByText("keeper/existing")).toBeInTheDocument();
    expect(mocks.ensure).toHaveBeenCalledTimes(2);
  });

  it("does not provision the expert for a viewer", () => {
    mocks.user.permissions = ["amoeba"];
    render(panel());
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(mocks.embedded).not.toHaveBeenCalled();
  });
});
