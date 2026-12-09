import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { BoardFrameSnapshot } from "../../versions/BoardV3";
import BoardContentFrame from "./BoardContentFrame";
import { envelope } from "./protocol";

const boot = "a".repeat(32);

it("retries a reloaded document that stalls after the previous boot rendered", () => {
  vi.useFakeTimers();
  try {
    const onError = vi.fn();
    render(
      <BoardContentFrame
        snapshot={snapshot("sales", 1)}
        title="Test board"
        onAction={vi.fn()}
        onError={onError}
      />,
    );
    const { iframe, channel } = frameEvents();
    const original = iframe.src;
    const prior = channel();
    prior.connect();
    const sent = prior.post.mock.calls[0][0];
    prior.receive("rendered", {
      sequence: sent.sequence,
      identity: sent.snapshot,
    });
    act(() => vi.advanceTimersByTime(15_000));
    expect(iframe.src).toBe(original);
    const reloaded = channel("b".repeat(32));
    reloaded.connect();
    expect(onError).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(15_000));
    expect(reloaded.close).toHaveBeenCalledOnce();
    expect(iframe.src).not.toBe(original);
    expect(onError).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(15_000));
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      sent.snapshot.versionId,
      sent.snapshot.revision,
    );
    expect(screen.getByRole("alert")).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it("shows local component errors without granting publication readiness until recovery", () => {
  const current = snapshot("sales", 3);
  const onRendered = vi.fn();
  const onError = vi.fn();
  const onAction = vi.fn();
  render(
    <BoardContentFrame
      snapshot={current}
      title="Test board"
      onAction={onAction}
      onRendered={onRendered}
      onError={onError}
    />,
  );
  const { iframe, channel } = frameEvents();
  const { connect, post, receive } = channel();
  connect();
  const sequence = post.mock.calls[0][0].sequence;
  const ack = { sequence, identity: current };
  receive("rendered", { ...ack, componentFailed: true });
  expect(iframe).toBeVisible();
  expect(onRendered).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledExactlyOnceWith(
    current.versionId,
    current.revision,
  );
  receive("action", { ...ack, action: { type: "detail", key: "sales" } });
  expect(onAction).toHaveBeenCalledOnce();
  receive("componentStatus", { ...ack, componentFailed: false });
  expect(onRendered).toHaveBeenCalledExactlyOnceWith(
    current.versionId,
    current.revision,
  );
});

function snapshot(tabId: string, revision: number) {
  return { tabId, revision, versionId: "draft-1" } as BoardFrameSnapshot;
}

function frameEvents() {
  const iframe = screen.getByTitle("Test board") as HTMLIFrameElement;
  const token = new URLSearchParams(new URL(iframe.src).hash.slice(1)).get(
    "instance",
  )!;
  const child = iframe.contentWindow!;
  const windowPost = vi
    .spyOn(child, "postMessage")
    .mockImplementation(() => {});
  function channel(bootId = boot) {
    const port = {
      postMessage: vi.fn(),
      close: vi.fn(),
      onmessage: null as ((event: MessageEvent) => void) | null,
    };
    function connect(
      origin = "null",
      source: Window = child,
      instance = token,
    ) {
      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            source,
            origin,
            ports: [port as unknown as MessagePort],
            data: envelope(instance, "ready", { boot: bootId }),
          }),
        ),
      );
    }
    function receive(type: string, fields: object) {
      act(
        () =>
          port.onmessage?.(
            new MessageEvent("message", {
              data: envelope(token, type, { boot: bootId, ...fields }),
            }),
          ),
      );
    }
    return { connect, receive, post: port.postMessage, close: port.close };
  }
  return { iframe, channel, windowPost };
}

it("sends the latest data only after the isolated instance is ready and acknowledges once", () => {
  const onRendered = vi.fn();
  const onAction = vi.fn();
  const first = snapshot("sales", 1);
  const latest = snapshot("sales", 2);
  const view = render(
    <BoardContentFrame
      snapshot={first}
      title="Test board"
      onAction={onAction}
      onRendered={onRendered}
    />,
  );
  const { iframe, channel, windowPost } = frameEvents();
  const { post, receive, connect } = channel();
  expect(iframe).toHaveAttribute("sandbox", "allow-scripts allow-modals");
  view.rerender(
    <BoardContentFrame
      snapshot={latest}
      title="Test board"
      onAction={onAction}
      onRendered={onRendered}
    />,
  );

  connect("https://somewhere.invalid");
  connect("null", window);
  connect("null", iframe.contentWindow!, "wrong");
  expect(post).not.toHaveBeenCalled();
  connect();
  expect(post).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "snapshot", snapshot: latest }),
  );
  expect(windowPost).not.toHaveBeenCalled();
  const sequence = post.mock.calls[0][0].sequence;
  receive("rendered", { sequence, identity: first });
  expect(onRendered).not.toHaveBeenCalled();
  receive("rendered", { sequence, identity: latest });
  receive("rendered", { sequence, identity: latest });
  expect(onRendered).toHaveBeenCalledExactlyOnceWith(
    latest.versionId,
    latest.revision,
  );
});

it("drops out-of-order acknowledgments and actions after a new scope delivery", () => {
  const onRendered = vi.fn();
  const onAction = vi.fn();
  const first = snapshot("sales", 1);
  const latest = snapshot("sales", 1); // Same draft revision, different data snapshot.
  const props = { title: "Test board", onAction, onRendered };
  const view = render(<BoardContentFrame {...props} snapshot={first} />);
  const { iframe, channel } = frameEvents();
  const { post, receive, connect } = channel();
  connect();
  const oldSequence = post.mock.calls[0][0].sequence;
  view.rerender(<BoardContentFrame {...props} snapshot={latest} />);
  const sequence = post.mock.calls[1][0].sequence;
  const action = { type: "detail", key: "sales" };
  receive("rendered", { sequence: oldSequence, identity: first });
  receive("action", { sequence: oldSequence, identity: first, action });
  receive("action", { sequence, identity: latest, action });
  expect(iframe.style.height).toBe("100%");
  expect(iframe).not.toBeVisible();
  expect(onRendered).not.toHaveBeenCalled();
  expect(onAction).not.toHaveBeenCalled();

  receive("rendered", { sequence, identity: latest });
  expect(iframe).toBeVisible();
  receive("action", {
    sequence,
    identity: latest,
    action: { type: "detail", key: 1 },
  });
  receive("action", { sequence, identity: latest, action });
  expect(onAction).toHaveBeenCalledExactlyOnceWith(action);
});

it("prints only the latest settled snapshot and drops any request made while data is pending", () => {
  const onAction = vi.fn();
  const onRendered = vi.fn();
  const pending = {
    ...snapshot("sales", 1),
    bindings: { trend: "loading" as const },
  };
  const settled = { ...pending, bindings: {} };
  const props = { title: "Test board", onAction, onRendered };
  const view = render(
    <BoardContentFrame {...props} snapshot={pending} printRequest={0} />,
  );
  const { channel } = frameEvents();
  const { connect, post, receive } = channel();
  connect();
  receive("rendered", {
    sequence: post.mock.calls[0][0].sequence,
    identity: pending,
  });
  expect(onRendered).not.toHaveBeenCalled();
  view.rerender(
    <BoardContentFrame {...props} snapshot={pending} printRequest={1} />,
  );
  expect(post).toHaveBeenCalledTimes(1);
  view.rerender(
    <BoardContentFrame {...props} snapshot={settled} printRequest={1} />,
  );
  const sequence = post.mock.calls[1][0].sequence;
  receive("rendered", { sequence, identity: settled });
  expect(onRendered).toHaveBeenCalledExactlyOnceWith(
    settled.versionId,
    settled.revision,
  );
  expect(post).toHaveBeenCalledTimes(2);
  view.rerender(
    <BoardContentFrame {...props} snapshot={settled} printRequest={2} />,
  );
  expect(post).toHaveBeenLastCalledWith(
    expect.objectContaining({ sequence, type: "print" }),
  );
});

it("reroutes to a fresh boot port and rejects late messages queued on the superseded document", () => {
  const first = snapshot("sales", 1);
  const latest = snapshot("sales", 2);
  const onAction = vi.fn();
  const onRendered = vi.fn();
  const onInvalidated = vi.fn();
  const props = { title: "Test board", onAction, onRendered, onInvalidated };
  const view = render(<BoardContentFrame snapshot={first} {...props} />);
  const { channel, windowPost } = frameEvents();
  const earlier = channel();
  earlier.connect();
  const previousSequence = earlier.post.mock.calls[0][0].sequence;
  earlier.receive("rendered", { sequence: previousSequence, identity: first });
  expect(onRendered).toHaveBeenCalledExactlyOnceWith(
    first.versionId,
    first.revision,
  );
  onRendered.mockClear();
  const newer = channel("b".repeat(32));
  newer.connect();
  expect(earlier.close).toHaveBeenCalledOnce();
  expect(onInvalidated).toHaveBeenCalledExactlyOnceWith(
    first.versionId,
    first.revision,
  );
  view.rerender(
    <BoardContentFrame snapshot={first} {...props} printRequest={1} />,
  );
  expect(newer.post).toHaveBeenCalledTimes(1);
  view.rerender(<BoardContentFrame snapshot={latest} {...props} />);
  expect(earlier.post).toHaveBeenCalledTimes(1);
  expect(newer.post).toHaveBeenLastCalledWith(
    expect.objectContaining({ snapshot: latest }),
  );
  const sequence = newer.post.mock.calls.at(-1)![0].sequence;
  earlier.receive("rendered", { sequence: previousSequence, identity: first });
  earlier.receive("action", {
    sequence,
    identity: latest,
    action: { type: "detail", key: "sales" },
  });
  expect(onAction).not.toHaveBeenCalled();
  expect(onRendered).not.toHaveBeenCalled();
  newer.receive("rendered", { sequence, identity: latest });
  expect(onRendered).toHaveBeenCalledExactlyOnceWith(
    latest.versionId,
    latest.revision,
  );
  expect(windowPost).not.toHaveBeenCalled();
  view.unmount();
  expect(newer.close).toHaveBeenCalledOnce();
});
