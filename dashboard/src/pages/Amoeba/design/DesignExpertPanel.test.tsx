import { act, render, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignConfig } from "../../../api/modules/amoebaDesign";
import type { ChatAttachment } from "../../Chat/hooks/sseHelpers";
import { useChatSend } from "../../Chat/hooks/useChatSend";
import DesignExpertPanel from "./DesignExpertPanel";

const mocks = vi.hoisted(() => ({
  expert: vi.fn(),
  getVersion: vi.fn(),
  changed: vi.fn(),
  list: vi.fn(),
  history: vi.fn(),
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
    changedVersion: mocks.changed,
    submitExpertDraft: mocks.submit,
  },
}));
vi.mock("../../../api/modules/octopThreads", () => ({
  octopThreadsApi: { list: mocks.list, history: mocks.history },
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
vi.mock("../../Chat/hooks/chatStore", () => ({}));
vi.mock("../../Chat/hooks/useSessions", () => ({
  isPendingThread: () => false,
  syncSessionHitlPolicy: vi.fn(),
}));
vi.mock("react-i18next", async () => {
  const { createInstance } = await import("i18next");
  const { default: en } = await import("../../../locales/en.json");
  const i18n = createInstance();
  await i18n.init({
    lng: "en",
    resources: { en: { translation: en } },
  });
  return { useTranslation: () => ({ t: i18n.t, i18n }) };
});

type Chat = {
  threadId: string | null;
  welcomeSuffix?: string;
  onThreadChange: (id: string) => void;
  prepareSend: (thread: string, text: string) => Promise<string>;
  onTurnFinished: (
    thread: string,
    completed: boolean,
    rejected?: boolean,
  ) => void;
  onDesignEdited: () => void;
  onSubmitBoundDesign?: (path: string) => Promise<void>;
};
const chat = (): Chat => mocks.chat.mock.lastCall?.[0];
const agentId = "amdesign-17-tabs";
const threadId = "thr_draft";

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
const props = {
  target: "finance",
  name: "Finance",
  revision: 1,
  onAccessError: vi.fn(),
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
    {
      thread_id: "another-tabs-active-thread",
      owned: true,
      channel_type: "dashboard",
      is_active: true,
    },
  ]);
  mocks.history.mockImplementation(async (_agent: string, id: string) => ({
    thread_id: id,
    messages: [],
  }));
  mocks.changed.mockReset().mockResolvedValue(undefined);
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
  it("places the tab design instructions in the chat welcome area only", async () => {
    const panel = render(<DesignExpertPanel {...props} />);
    await waitFor(() => expect(chat()?.welcomeSuffix).toContain("top menu"));
    expect(panel.queryByText(chat().welcomeSuffix!)).toBeNull();

    panel.rerender(<DesignExpertPanel {...props} target="frame" />);
    await waitFor(() => expect(chat()?.welcomeSuffix).toBeUndefined());
  });

  it("sends an HTML demo with the live metric layout contract for the saved draft", async () => {
    mocks.expert.mockResolvedValue({
      agent_id: agentId,
      metrics: { local_metric_key: "Local metric label" },
    });
    storage.set(
      `octop:amoeba:design-thread:${agentId}:${props.draftId}`,
      threadId,
    );
    render(<DesignExpertPanel {...props} />);
    await waitFor(() => expect(chat()).toBeDefined());
    await waitFor(() => expect(chat()?.threadId).toBe(threadId));
    const prompt = "Use the attached design for gasoline sales.";
    const attachment: ChatAttachment = {
      kind: "file",
      filename: "demo.html",
      mediaType: "text/html",
      url: "/api/uploads/demo.html",
      workspacePath: "inbound/demo.html",
    };
    const sendMessage = vi.fn();
    const { result } = renderHook(
      () =>
        useChatSend({
          embedded: {
            onThreadChange: vi.fn(),
            prepareSend: chat().prepareSend,
            onSendError: vi.fn(),
            onPreparing: vi.fn(),
            designDraftId: props.draftId,
          },
          activeThreadId: threadId,
          resolvedAgentId: agentId,
          selectedModel: null,
          selectedConnectors: [],
          selectedKnowledgeBaseIds: [],
          reasoningMode: "auto",
          reasoningEffort: null,
          sendMessage,
          createSession: vi.fn(),
          t: ((key: string) => key) as never,
        }),
      { wrapper: MemoryRouter },
    );

    act(() => result.current.handleSend(prompt, [attachment]));

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    const [content, , sentAgent, sentAttachments, sentThread] =
      sendMessage.mock.calls[0];
    expect(content).toBe(prompt);
    expect([sentAgent, sentAttachments, sentThread]).toEqual([
      agentId,
      [attachment],
      threadId,
    ]);
    expect(sendMessage.mock.calls[0].at(-1)).toBe(props.draftId);
  });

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
  it("restores a pinned thread directly and skips another draft's active thread", async () => {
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
    expect(mocks.history).toHaveBeenCalledExactlyOnceWith(agentId, threadId, {
      limit: 1,
    });
    const another = render(
      <DesignExpertPanel {...props} target="oil" draftId="new-draft" />,
    );
    await waitFor(() => expect(chat()?.threadId).toBe(null));
    another.unmount();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("displays a committed revision before the turn ends and ignores late revisions", async () => {
    await start();
    mocks.changed.mockResolvedValueOnce({
      ...saved,
      revision: 3,
      published: false,
    });
    act(() => chat().onDesignEdited());
    await waitFor(() => expect(props.onDraftCreated).toHaveBeenCalledTimes(1));
    expect(props.onDraftBusyChange.mock.lastCall).toEqual([true]);
    mocks.changed.mockResolvedValueOnce({
      ...saved,
      revision: 2,
      published: false,
    });
    await act(async () => chat().onTurnFinished(threadId, true));
    expect(props.onDraftCreated).toHaveBeenCalledTimes(1);
    expect(props.onDraftBusyChange.mock.lastCall).toEqual([false]);
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("releases a rejected turn without writing a workspace file", async () => {
    await start();
    await act(async () => chat().onTurnFinished(threadId, false, true));
    expect(props.onDraftBusyChange.mock.lastCall).toEqual([false]);
    expect(mocks.mkdir).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("drops the editor when the conditional revision read is forbidden", async () => {
    await start();
    mocks.changed.mockRejectedValueOnce(
      new Error('403 {"error":{"code":"FORBIDDEN"}}'),
    );
    act(() => chat().onDesignEdited());
    await waitFor(() => expect(props.onAccessError).toHaveBeenCalledTimes(1));
  });
});
