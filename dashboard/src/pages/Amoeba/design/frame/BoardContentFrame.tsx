import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type {
  BoardFrameAction,
  BoardFrameSnapshot,
} from "../../versions/BoardV3";
import {
  createToken,
  envelope,
  isBoardFrameAction,
  sameIdentity,
  validEnvelope,
  validIdentity,
} from "./protocol";

interface Props {
  snapshot: BoardFrameSnapshot;
  onAction: (action: BoardFrameAction) => void;
  onRendered?: (versionId: string, revision: number) => void;
  onError?: (versionId: string, revision: number) => void;
  onInvalidated?: (versionId: string, revision: number) => void;
  printRequest?: number;
  title?: string;
}

interface Delivery {
  snapshot: BoardFrameSnapshot;
  sequence: number;
  rendered: boolean;
  failed: boolean;
  componentFailed: boolean;
}

const renderTimeout = 15_000;

function createFrameUrl(): { url: string; token: string } {
  const token = createToken();
  const url = new URL(
    import.meta.env.BASE_URL + "amoeba-frame.html",
    window.location.origin,
  );
  url.hash = new URLSearchParams({
    instance: token,
    parent: window.location.origin,
  }).toString();
  return { url: url.href, token };
}

export function BoardContentFrame(props: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const current = useRef(props);
  const delivery = useRef<Delivery | null>(null);
  const connection = useRef<{ boot: string; port: MessagePort }>();
  const bootIds = useRef(new Set<string>());
  const sequence = useRef(0);
  const handledPrint = useRef(props.printRequest);
  const [failure, setFailure] = useState<BoardFrameSnapshot>();
  const [painted, setPainted] = useState<BoardFrameSnapshot>();
  const [{ url, token }, setFrameUrl] = useState(createFrameUrl);
  const automaticRetry = useRef(false);
  const timeout = useRef<number>();
  const restart = useCallback(() => {
    connection.current?.port.close();
    connection.current = undefined;
    setPainted(undefined);
    setFailure(undefined);
    setFrameUrl(createFrameUrl());
  }, []);

  const fail = useCallback((sent: Delivery) => {
    if (sent.failed) return;
    sent.failed = true;
    setFailure(sent.snapshot);
    setPainted(undefined);
    current.current.onError?.(sent.snapshot.versionId, sent.snapshot.revision);
  }, []);

  const send = useCallback(() => {
    const target = connection.current;
    const sent = delivery.current;
    if (!target || !sent) return;
    try {
      target.port.postMessage(
        envelope(token, "snapshot", {
          boot: target.boot,
          sequence: sent.sequence,
          snapshot: sent.snapshot,
        }),
      );
    } catch {
      fail(sent);
    }
  }, [fail, token]);

  const expectRendered = useCallback(
    (sent: Delivery) => {
      window.clearTimeout(timeout.current);
      timeout.current = window.setTimeout(() => {
        if (delivery.current !== sent || sent.rendered) return;
        if (!automaticRetry.current) {
          automaticRetry.current = true;
          restart();
        } else fail(sent);
      }, renderTimeout);
    },
    [fail, restart],
  );

  useLayoutEffect(() => {
    current.current = props;
  }, [props]);

  useLayoutEffect(() => {
    function receive(
      event: MessageEvent<unknown>,
      bound: { boot: string; port: MessagePort },
    ) {
      const data = event.data;
      if (connection.current !== bound || !validEnvelope(data, token)) return;
      const sent = delivery.current;
      if (
        !sent ||
        data.boot !== bound.boot ||
        data.sequence !== sent.sequence ||
        !validIdentity(data.identity) ||
        !sameIdentity(data.identity, sent.snapshot)
      )
        return;
      if (data.type === "error") {
        fail(sent);
        return;
      }
      const reportResult = () => {
        if (sent.componentFailed) {
          current.current.onError?.(
            sent.snapshot.versionId,
            sent.snapshot.revision,
          );
        } else if (
          !Object.values(sent.snapshot.bindings ?? {}).includes("loading")
        ) {
          current.current.onRendered?.(
            sent.snapshot.versionId,
            sent.snapshot.revision,
          );
        }
      };
      if (
        data.type === "componentStatus" &&
        sent.rendered &&
        !sent.failed &&
        typeof data.componentFailed === "boolean" &&
        sent.componentFailed !== data.componentFailed
      ) {
        sent.componentFailed = data.componentFailed;
        reportResult();
      }
      if (data.type === "rendered" && !sent.rendered && !sent.failed) {
        sent.rendered = true;
        window.clearTimeout(timeout.current);
        automaticRetry.current = false;
        sent.componentFailed = data.componentFailed === true;
        setFailure(undefined);
        setPainted(sent.snapshot);
        reportResult();
      }
      if (
        data.type === "action" &&
        sent.rendered &&
        !sent.failed &&
        isBoardFrameAction(data.action)
      ) {
        current.current.onAction(data.action);
      }
    }

    function connect(event: MessageEvent<unknown>) {
      const data = event.data;
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null" ||
        !validEnvelope(data, token) ||
        data.type !== "ready" ||
        typeof data.boot !== "string" ||
        !/^[a-f0-9]{32}$/.test(data.boot) ||
        bootIds.current.has(data.boot) ||
        event.ports.length !== 1
      )
        return;
      // The child creates the channel in its document. A later navigation
      // cannot receive this port or any messages sent to it.
      connection.current?.port.close();
      bootIds.current.add(data.boot);
      const bound = { boot: data.boot, port: event.ports[0] };
      connection.current = bound;
      bound.port.onmessage = (message) => receive(message, bound);
      bound.port.onmessageerror = () => {
        if (connection.current === bound && delivery.current)
          fail(delivery.current);
      };
      const sent = delivery.current;
      if (sent) {
        if (sent.rendered && !sent.failed && !sent.componentFailed) {
          current.current.onInvalidated?.(
            sent.snapshot.versionId,
            sent.snapshot.revision,
          );
        }
        setPainted(undefined);
        sent.sequence = ++sequence.current;
        sent.rendered = false;
        sent.failed = false;
        sent.componentFailed = false;
        expectRendered(sent);
      }
      send();
    }
    window.addEventListener("message", connect);
    return () => {
      window.removeEventListener("message", connect);
      connection.current?.port.close();
      connection.current = undefined;
    };
  }, [expectRendered, fail, send, token]);

  useLayoutEffect(() => {
    const sent = {
      snapshot: props.snapshot,
      sequence: ++sequence.current,
      rendered: false,
      failed: false,
      componentFailed: false,
    };
    delivery.current = sent;
    send();
    expectRendered(sent);
    return () => window.clearTimeout(timeout.current);
  }, [expectRendered, props.snapshot, send]);

  useLayoutEffect(() => {
    if (handledPrint.current === props.printRequest) return;
    handledPrint.current = props.printRequest;
    const active = connection.current;
    const sent = delivery.current;
    if (
      !active ||
      !sent?.rendered ||
      sent.failed ||
      sent.componentFailed ||
      Object.values(sent.snapshot.bindings ?? {}).includes("loading")
    )
      return;
    active.port.postMessage(
      envelope(token, "print", { boot: active.boot, sequence: sent.sequence }),
    );
  }, [props.printRequest, token]);

  return (
    <>
      {failure === props.snapshot && (
        <p role="alert">
          {props.snapshot.locale === "en"
            ? "Unable to render the board."
            : "无法显示经营看板。"}
          <button type="button" onClick={restart}>
            {props.snapshot.locale === "en" ? "Reload" : "重新加载"}
          </button>
        </p>
      )}
      <iframe
        ref={frame}
        title={props.title ?? "经营看板"}
        sandbox="allow-scripts allow-modals"
        referrerPolicy="no-referrer"
        src={url}
        style={{
          display: "block",
          width: "100%",
          minHeight: 0,
          height: "100%",
          flex: 1,
          border: 0,
          visibility: painted === props.snapshot ? "visible" : "hidden",
        }}
      />
    </>
  );
}

export default BoardContentFrame;
