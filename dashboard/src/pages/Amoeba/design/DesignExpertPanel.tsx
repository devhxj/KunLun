import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Alert, Button, Spin } from "antd";
import { useTranslation } from "react-i18next";
import {
  amoebaDesignApi,
  type DesignVersion,
} from "../../../api/modules/amoebaDesign";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import {
  apiErrorMessage,
  isNotFoundApiError,
  parseApiError,
} from "../../../utils/apiError";
import styles from "../versions/BoardExpertPanel.module.less";

const BoardEmbeddedChat = lazy(() =>
  import("../../Chat").then(({ BoardEmbeddedChat }) => ({
    default: BoardEmbeddedChat,
  })),
);

type Props = {
  target: string;
  draftId: string;
  revision: number;
  onDraftCreated: (version: DesignVersion) => void;
  onDraftBusyChange: (busy: boolean) => void;
  onAccessError: (error: unknown) => void;
};

function pin(agent: string, draft: string, value?: string | null) {
  const key = `octop:amoeba:design-thread:${agent}:${draft}`;
  try {
    if (value === null) localStorage.removeItem(key);
    else if (value) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export default function DesignExpertPanel(props: Props) {
  const { t } = useTranslation();
  const { target, draftId, revision } = props;
  const [agentId, setAgentId] = useState<string | null>(null);
  const [thread, setThread] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [provisionError, setProvisionError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const callbacks = useRef(props);
  callbacks.current = props;
  const latest = useRef(revision);
  latest.current = Math.max(latest.current, revision);
  const active = useRef<string | null>(null);
  const observed = useRef<string | null>(null);
  const nextHistoryRead = useRef(0);
  const mounted = useRef(false);
  const trigger = useRef<() => void>(() => {});

  const receive = useCallback(
    (version: DesignVersion) => {
      if (
        !mounted.current ||
        version.target !== target ||
        version.id !== draftId
      )
        return;
      if (!version.published && (version.revision ?? 0) <= latest.current)
        return;
      latest.current = Math.max(version.revision ?? 0, latest.current);
      callbacks.current.onDraftCreated(version);
    },
    [target, draftId],
  );

  useEffect(() => {
    let alive = true;
    mounted.current = true;
    setProvisionError(null);
    void (async () => {
      const { agent_id } = await amoebaDesignApi.expert(target);
      let saved = pin(agent_id, draftId);
      if (saved) {
        try {
          const history = await octopThreadsApi.history(agent_id, saved, {
            limit: 1,
          });
          if (alive && (history.turn_active || history.hitl_pending)) {
            active.current = saved;
            observed.current = saved;
            callbacks.current.onDraftBusyChange(true);
          }
        } catch (cause) {
          if (!isNotFoundApiError(cause)) throw cause;
          saved = pin(agent_id, draftId, null);
        }
      }
      if (alive) {
        setThread(saved);
        setAgentId(agent_id);
        setProvisionError(null);
      }
    })().catch((cause) => {
      if (alive) setProvisionError(cause);
    });
    return () => {
      alive = false;
      mounted.current = false;
      if (active.current) callbacks.current.onDraftBusyChange(false);
      active.current = null;
      observed.current = null;
    };
  }, [target, draftId, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      clearTimeout(timer);
      if (controller.signal.aborted || document.visibilityState === "hidden")
        return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        const changed = await amoebaDesignApi.changedVersion(
          target,
          draftId,
          latest.current,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (changed) receive(changed);
        const running = active.current;
        if (running && agentId && Date.now() >= nextHistoryRead.current) {
          nextHistoryRead.current = Date.now() + 5000;
          const history = await octopThreadsApi.history(agentId, running, {
            limit: 1,
          });
          if (controller.signal.aborted || active.current !== running) return;
          if (history.turn_active || history.hitl_pending)
            observed.current = running;
          else if (observed.current === running) {
            active.current = null;
            observed.current = null;
            callbacks.current.onDraftBusyChange(false);
          }
        }
        setError(null);
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (
          parseApiError(cause)?.code === "FORBIDDEN" ||
          isNotFoundApiError(cause)
        )
          callbacks.current.onAccessError(cause);
        else setError(cause);
      } finally {
        reading = false;
        if (!controller.signal.aborted) {
          timer = setTimeout(
            refresh,
            again ? 0 : active.current ? 2000 : 10000,
          );
          again = false;
        }
      }
    }
    trigger.current = refresh;
    void refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      trigger.current = () => {};
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [target, draftId, agentId, receive]);

  const finish = useCallback((id: string) => {
    if (active.current === id) {
      active.current = null;
      observed.current = null;
      callbacks.current.onDraftBusyChange(false);
    }
    trigger.current();
  }, []);

  async function prepare(id: string, text: string) {
    if (active.current) throw new Error(t("amoeba.designExpert.pendingDraft"));
    const draft = await amoebaDesignApi.version(target, draftId);
    if (!mounted.current || draft.target !== target || draft.id !== draftId)
      throw new Error(t("amoeba.designExpert.prepareError"));
    receive(draft);
    if (draft.published) throw new Error(t("amoeba.designExpert.published"));
    active.current = id;
    nextHistoryRead.current = Date.now() + 2000;
    callbacks.current.onDraftBusyChange(true);
    trigger.current();
    return text;
  }

  return (
    <section
      className={styles.panel}
      aria-label={t("amoeba.designExpert.title")}
    >
      {(provisionError != null || error != null) && (
        <Alert
          type="warning"
          message={apiErrorMessage(
            provisionError ?? error,
            t(
              provisionError
                ? "amoeba.designExpert.provisionError"
                : "amoeba.designExpert.prepareError",
            ),
            t,
          )}
          action={
            <Button
              size="small"
              onClick={() =>
                agentId ? trigger.current() : setAttempt((n) => n + 1)
              }
            >
              {t("amoeba.designExpert.retry")}
            </Button>
          }
        />
      )}
      {agentId ? (
        <div className={styles.chat}>
          <Suspense fallback={<Spin />}>
            <BoardEmbeddedChat
              agentId={agentId}
              threadId={thread}
              designDraftId={draftId}
              onThreadChange={(id) => {
                if (active.current && active.current !== id) return;
                pin(agentId, draftId, id);
                setThread(id);
              }}
              inputPlaceholder={
                target === "frame"
                  ? undefined
                  : t("amoeba.designExpert.tabInputPlaceholder")
              }
              welcomeSuffix={
                target === "frame"
                  ? undefined
                  : t("amoeba.designExpert.tabInputHint")
              }
              prepareSend={prepare}
              onTurnFinished={finish}
              onDesignEdited={() => {
                trigger.current();
              }}
            />
          </Suspense>
        </div>
      ) : (
        !provisionError &&
        !error && (
          <Spin
            size="small"
            aria-label={t("amoeba.designExpert.provisioning")}
          />
        )
      )}
    </section>
  );
}
