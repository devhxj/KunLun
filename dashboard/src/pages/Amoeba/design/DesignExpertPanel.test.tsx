import { act, render, waitFor, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignConfig } from "../../../api/modules/amoebaDesign";
import DesignExpertPanel from "./DesignExpertPanel";

const mocks = vi.hoisted(() => ({
  expert: vi.fn(),
  getVersion: vi.fn(),
  list: vi.fn(),
  listDirectory: vi.fn(),
  mkdir: vi.fn(),
  read: vi.fn(),
  submit: vi.fn(),
  chat: vi.fn(),
}));

vi.mock("../../../api/modules/amoebaDesign", () => ({
  amoebaDesignApi: {
    expert: mocks.expert,
    version: mocks.getVersion,
    submitExpertDraft: mocks.submit,
  },
}));
vi.mock("../../../api/modules/octopThreads", () => ({
  octopThreadsApi: { list: mocks.list },
}));
vi.mock("../../../api/modules/workspace", () => ({
  workspaceApi: {
    listAgentWorkspaceDirectory: mocks.listDirectory,
    mkdirWorkspaceDir: mocks.mkdir,
    readWorkspaceFile: mocks.read,
  },
}));
vi.mock("../../Chat", () => ({
  BoardEmbeddedChat: (props: Chat) => {
    mocks.chat(props);
    return null;
  },
}));

type Chat = {
  threadId: string | null;
  onThreadChange: (id: string) => void;
  prepareSend: (thread: string, text: string) => Promise<string>;
  onTurnFinished: (
    thread: string,
    completed: boolean,
    rejected?: boolean,
  ) => void;
  boundDesignPath?: string | null;
  onSubmitBoundDesign?: (path: string) => Promise<void>;
};
const chat = (): Chat => mocks.chat.mock.lastCall?.[0];
const agentId = "amdesign-17-finance";
const threadId = "thr_draft";
const path = "design-drafts/thr_draft/draft.json";
const config: DesignConfig = {
  template: "finance",
  heading: "Finance",
  metrics: [],
  blocks: ["discounts"],
};
const saved = {
  id: "current",
  target: "finance",
  config: { ...config, heading: "Updated" },
};
const thread = (id: string, owned = true) => ({
  thread_id: id,
  owned,
  channel_type: "dashboard",
  is_active: true,
});
const props = {
  target: "finance",
  name: "Finance",
  reference: { base_version_id: "v3-finance", config },
  draftId: "current",
  onDraftCreated: vi.fn(),
  onDraftBusyChange: vi.fn(),
};
const storage = new Map<string, string>();

beforeEach(() => {
  vi.clearAllMocks();
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  mocks.expert.mockResolvedValue({ agent_id: agentId, metrics: {} });
  mocks.getVersion.mockResolvedValue({
    ...saved,
    config,
    published: false,
    base_version_id: "v3-finance",
  });
  mocks.list.mockResolvedValue([
    thread("older"),
    thread(threadId),
    thread("foreign", false),
  ]);
  mocks.listDirectory.mockResolvedValue([]);
  mocks.mkdir.mockResolvedValue({});
  mocks.read.mockResolvedValue({ content: "previous output" });
  mocks.submit.mockResolvedValue(saved);
});
afterEach(() => vi.unstubAllGlobals());

async function start() {
  render(<DesignExpertPanel {...props} />);
  await waitFor(() => expect(chat()).toBeDefined());
  act(() => chat().onThreadChange(threadId));
  await act(async () => {
    await chat().prepareSend(threadId, "Update the heading");
  });
}

describe("draft-bound design expert", () => {
  it("reports a published draft and rejects sending before preparing workspace output", async () => {
    const published = { ...saved, published: true };
    mocks.getVersion.mockResolvedValue(published);
    render(<DesignExpertPanel {...props} />);
    await waitFor(() => expect(chat()).toBeDefined());
    await expect(
      chat().prepareSend(threadId, "Change title"),
    ).rejects.toThrow();
    expect(mocks.getVersion).toHaveBeenCalledExactlyOnceWith(
      "finance",
      "current",
    );
    expect(props.onDraftCreated).toHaveBeenCalledExactlyOnceWith(published);
    expect(mocks.mkdir).not.toHaveBeenCalled();
    expect(props.onDraftBusyChange).not.toHaveBeenCalled();
  });
  it("restores only the owned thread pinned to the same draft, including after remount", async () => {
    storage.set("octop:amoeba:design-thread:" + agentId, "older");
    storage.set(
      "octop:amoeba:design-thread:" + agentId + ":foreign-draft",
      "foreign",
    );
    const first = render(<DesignExpertPanel {...props} />);
    await waitFor(() => expect(chat()?.threadId).toBe(null));
    act(() => chat().onThreadChange(threadId));
    first.unmount();
    render(<DesignExpertPanel {...props} />);
    await waitFor(() => expect(chat()?.threadId).toBe(threadId));
    const another = render(
      <DesignExpertPanel {...props} draftId="foreign-draft" />,
    );
    await waitFor(() => expect(chat()?.threadId).toBe(null));
    another.unmount();
  });

  it("applies changed output once to the bound draft after its own turn finishes", async () => {
    await start();
    mocks.read.mockResolvedValue({ content: "changed output" });
    await act(async () => chat().onTurnFinished("older", true));
    expect(mocks.submit).not.toHaveBeenCalled();
    await act(async () => {
      chat().onTurnFinished(threadId, true);
      chat().onTurnFinished(threadId, true);
    });
    expect(mocks.submit).toHaveBeenCalledExactlyOnceWith(agentId, path, {
      draft_id: "current",
      expected_config: config,
    });
    expect(props.onDraftCreated).toHaveBeenCalledExactlyOnceWith(saved);
    expect(props.onDraftBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  it("leaves a prior output untouched when the turn generates no change", async () => {
    await start();
    await act(async () => chat().onTurnFinished(threadId, false));
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(props.onDraftCreated).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(props.onDraftBusyChange.mock.calls).toEqual([[true], [false]]),
    );
  });

  it("offers a changed file from an interrupted turn for review without auto applying it", async () => {
    await start();
    mocks.read.mockResolvedValue({ content: "partial output" });
    await act(async () => chat().onTurnFinished(threadId, false));
    await waitFor(() => expect(chat().boundDesignPath).toBe(path));
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(props.onDraftBusyChange.mock.calls).toEqual([[true]]);
  });

  it("releases the publish lock without examining another running turn's file when send was rejected", async () => {
    await start();
    mocks.read.mockResolvedValue({ content: "different concurrent output" });
    await act(async () => chat().onTurnFinished(threadId, false, true));
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(props.onDraftBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  it("recovers pending output after remount for manual application with its original comparison config", async () => {
    const first = render(<DesignExpertPanel {...props} />);
    await waitFor(() => expect(chat()?.threadId).toBe(null));
    await act(async () => {
      await chat().prepareSend(threadId, "Update the heading");
    });
    act(() => chat().onThreadChange(threadId));
    expect(chat().threadId).toBe(threadId);
    first.unmount();
    mocks.read.mockResolvedValue({ content: "changed output" });
    render(
      <DesignExpertPanel
        {...props}
        reference={{
          ...props.reference,
          config: { ...config, heading: "Concurrent edit" },
        }}
      />,
    );
    await waitFor(() => expect(chat().boundDesignPath).toBe(path));
    expect(mocks.submit).not.toHaveBeenCalled();
    await act(async () => {
      await chat().onSubmitBoundDesign?.(path);
    });
    expect(props.onDraftCreated).toHaveBeenCalledWith(saved);
    expect(mocks.submit).toHaveBeenCalledExactlyOnceWith(agentId, path, {
      draft_id: "current",
      expected_config: config,
    });
  });

  it("holds publication on conflict and gives the matching dock file the same CAS request", async () => {
    await start();
    mocks.read.mockResolvedValue({ content: "changed output" });
    mocks.submit.mockRejectedValueOnce(new Error("Version conflict"));
    await act(async () => chat().onTurnFinished(threadId, true));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(props.onDraftBusyChange.mock.calls).toEqual([[true]]);
    expect(chat().boundDesignPath).toBe(path);
    await act(async () => {
      await chat().onSubmitBoundDesign?.("design-drafts/older/draft.json");
    });
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    await act(async () => {
      await chat().onSubmitBoundDesign?.(path);
    });
    expect(mocks.submit.mock.calls).toEqual([
      [agentId, path, { draft_id: "current", expected_config: config }],
      [agentId, path, { draft_id: "current", expected_config: config }],
    ]);
    expect(props.onDraftCreated).toHaveBeenCalledExactlyOnceWith(saved);
    expect(props.onDraftBusyChange.mock.calls).toEqual([[true], [false]]);
  });
});
