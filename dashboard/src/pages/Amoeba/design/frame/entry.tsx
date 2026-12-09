import { ConfigProvider, theme } from "antd";
import { Component, useLayoutEffect, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  BoardFrameContent,
  type BoardFrameAction,
  type BoardFrameSnapshot,
} from "../../versions/BoardV3";
import {
  createToken,
  envelope,
  frameLocation,
  validEnvelope,
  validIdentity,
  validSequence,
  type FrameIdentity,
} from "./protocol";

interface DisplayProps {
  snapshot: BoardFrameSnapshot;
  report: (type: string, fields?: object) => void;
}

class ContentErrorBoundary extends Component<{
  children: ReactNode;
  onError: () => void;
  sequence: number;
}> {
  state = { failed: false, sequence: this.props.sequence };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: { sequence: number },
    state: { sequence: number },
  ) {
    return props.sequence === state.sequence
      ? null
      : { failed: false, sequence: props.sequence };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Display({ snapshot, report }: DisplayProps) {
  const failedNodes = useRef(new Set<string>());
  const committed = useRef(false);
  useLayoutEffect(() => {
    document.scrollingElement?.scrollTo?.(0, 0);
  }, [snapshot.activeChapterId]);

  useLayoutEffect(() => {
    document.documentElement.lang = snapshot.locale;
    let active = true;
    committed.current = false;
    queueMicrotask(() => {
      if (!active) return;
      committed.current = true;
      report("rendered", { componentFailed: failedNodes.current.size > 0 });
    });
    return () => {
      active = false;
    };
  }, [snapshot, report]);

  const dark = "dark" in snapshot && snapshot.dark === true;
  return (
    <ConfigProvider
      theme={{ algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm }}
    >
      <BoardFrameContent
        snapshot={snapshot}
        onAction={(action: BoardFrameAction) => report("action", { action })}
        onComponentError={(nodeId) => {
          failedNodes.current.add(nodeId);
          if (committed.current)
            report("componentStatus", { componentFailed: true });
        }}
        onComponentRecovered={(nodeId) => {
          failedNodes.current.delete(nodeId);
          if (committed.current && !failedNodes.current.size)
            report("componentStatus", { componentFailed: false });
        }}
      />
    </ConfigProvider>
  );
}

const element = document.getElementById("root");
const location = frameLocation(new URL(window.location.href));

if (element && location && window.parent !== window) {
  const { token, parentOrigin } = location;
  const boot = createToken();
  const root = createRoot(element);
  let latest = 0;
  let painted = 0;
  const { port1, port2 } = new MessageChannel();
  window.addEventListener("pagehide", () => port1.close(), { once: true });

  port1.onmessage = (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (!validEnvelope(data, token) || data.boot !== boot) return;
    if (data.type === "print") {
      if (painted > 0 && data.sequence === latest && painted === latest)
        window.print();
      return;
    }
    if (
      data.type !== "snapshot" ||
      !validSequence(data.sequence) ||
      data.sequence <= latest ||
      !validIdentity(data.snapshot)
    ) {
      return;
    }
    const sequence = data.sequence;
    latest = sequence;
    // The authenticated parent owns the payload and API validation. Identity
    // checks here also keep a late render from acknowledging a newer delivery.
    const snapshot = data.snapshot as BoardFrameSnapshot;
    const identity: FrameIdentity = {
      tabId: snapshot.tabId,
      versionId: snapshot.versionId,
      revision: snapshot.revision,
    };
    const report = (type: string, fields: object = {}) => {
      if (latest === sequence) {
        if (type === "rendered") painted = sequence;
        port1.postMessage(
          envelope(token, type, { ...fields, boot, sequence, identity }),
        );
      }
    };
    root.render(
      <ContentErrorBoundary sequence={sequence} onError={() => report("error")}>
        <Display
          key={JSON.stringify([
            snapshot.tabId,
            snapshot.versionId,
            snapshot.revision,
          ])}
          snapshot={snapshot}
          report={report}
        />
      </ContentErrorBoundary>,
    );
  };
  window.parent.postMessage(envelope(token, "ready", { boot }), parentOrigin, [
    port2,
  ]);
}
