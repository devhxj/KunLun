import { act, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { useChatSend } from "./useChatSend";

const pending = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("./chatStore", () => ({
  appendUserMessage: pending.write,
}));
vi.mock("./useSessions", () => ({
  isPendingThread: () => false,
  syncSessionHitlPolicy: vi.fn(),
}));
vi.mock("../../../utils/antdMessage", () => ({ message: {} }));

beforeEach(() => {
  vi.clearAllMocks();
});

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <MemoryRouter initialEntries={["/amoeba?version=draft"]}>
      {children}
    </MemoryRouter>
  );
}

it("starts and sends an embedded turn through its fixed agent without changing the route or main chat state", async () => {
  const onThreadChange = vi.fn();
  const prepareSend = vi.fn().mockResolvedValue("Board context and prompt");
  const sendMessage = vi.fn();
  const onPreparing = vi.fn();
  const onSendError = vi.fn();
  const createSession = vi.fn(() => ({
    session: { id: "unused", name: "", threadId: "", updatedAt: null },
    resolvedId: Promise.resolve("thr_board"),
  }));
  const { result } = renderHook(
    () => ({
      ...useChatSend({
        embedded: {
          onThreadChange,
          prepareSend,
          onPreparing,
          onSendError,
          designDraftId: "design-draft-1",
        },
        activeThreadId: null,
        resolvedAgentId: "board-expert",
        selectedModel: "example/current",
        selectedConnectors: ["board-db"],
        selectedKnowledgeBaseIds: [],
        reasoningMode: "auto",
        reasoningEffort: null,
        sendMessage,
        createSession,
        t: ((key: string) => key) as never,
      }),
      location: useLocation(),
    }),
    { wrapper },
  );

  act(() => {
    expect(
      result.current.handleSend("prompt", undefined, {
        agentId: "global-expert",
      }),
    ).toBe(true);
  });
  await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  expect(prepareSend).toHaveBeenCalledExactlyOnceWith("thr_board", "prompt");
  expect(onThreadChange).toHaveBeenCalledExactlyOnceWith("thr_board");
  expect(sendMessage.mock.calls[0].slice(0, 7)).toEqual([
    "Board context and prompt",
    "",
    "board-expert",
    undefined,
    "thr_board",
    "example/current",
    ["board-db"],
  ]);
  expect(sendMessage.mock.calls[0].at(-1)).toBe("design-draft-1");
  expect(
    result.current.location.pathname + result.current.location.search,
  ).toBe("/amoeba?version=draft");
  expect(pending.write).not.toHaveBeenCalled();
  expect(onPreparing.mock.calls).toEqual([[true], [false]]);
  expect(onSendError).not.toHaveBeenCalled();
});

it("leaves pending main-chat messages alone on mount and when its global event fires", () => {
  const storage = { getItem: pending.read, removeItem: pending.remove };
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  try {
    const createSession = vi.fn();
    renderHook(
      () =>
        useChatSend({
          embedded: {
            onThreadChange: vi.fn(),
            onPreparing: vi.fn(),
            onSendError: vi.fn(),
          },
          activeThreadId: "thr_board",
          resolvedAgentId: "board-expert",
          selectedModel: null,
          selectedConnectors: [],
          selectedKnowledgeBaseIds: [],
          reasoningMode: "auto",
          reasoningEffort: null,
          sendMessage: vi.fn(),
          createSession,
          t: ((key: string) => key) as never,
        }),
      { wrapper },
    );

    act(() => window.dispatchEvent(new Event("octop:pending-chat-message")));
    expect(pending.read).not.toHaveBeenCalled();
    expect(pending.remove).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  } finally {
    if (descriptor)
      Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
