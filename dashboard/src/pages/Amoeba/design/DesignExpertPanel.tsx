import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Alert, Button, Spin } from "antd";
import { FileCheck2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  amoebaDesignApi,
  type DesignConfig,
  type DesignVersion,
} from "../../../api/modules/amoebaDesign";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { workspaceApi } from "../../../api/modules/workspace";
import { apiErrorMessage, isNotFoundApiError } from "../../../utils/apiError";
import styles from "../versions/BoardExpertPanel.module.less";

const BoardEmbeddedChat = lazy(() =>
  import("../../Chat").then(({ BoardEmbeddedChat }) => ({
    default: BoardEmbeddedChat,
  })),
);

type Props = {
  target: string;
  name: string;
  reference: { base_version_id: string | null; config: DesignConfig };
  onDraftCreated: (draft: DesignVersion) => void;
  draftId?: string;
  onDraftBusyChange?: (busy: boolean) => void;
};

type PendingDraft = {
  threadId: string;
  expectedConfig: DesignConfig;
  previousContent: string | null;
};

function threadPin(
  agentId: string,
  draftId?: string,
  threadId?: string | null,
) {
  const key = `octop:amoeba:design-thread:${agentId}${
    draftId ? `:${draftId}` : ""
  }`;
  try {
    if (threadId) window.localStorage.setItem(key, threadId);
    else if (threadId === null && draftId) window.localStorage.removeItem(key);
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function pendingDraft(
  agentId: string,
  draftId: string,
  job?: PendingDraft | null,
): PendingDraft | null {
  const key = `octop:amoeba:pending-design-output:${agentId}:${draftId}`;
  try {
    if (job === undefined)
      return JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (job) window.localStorage.setItem(key, JSON.stringify(job));
    else window.localStorage.removeItem(key);
  } catch {
    // The mounted panel can still complete the submission.
  }
  return null;
}

async function readDraftContent(agentId: string, path: string) {
  try {
    return (await workspaceApi.readWorkspaceFile(agentId, path)).content;
  } catch (error) {
    if (isNotFoundApiError(error)) return null;
    throw error;
  }
}

export default function DesignExpertPanel(props: Props) {
  return (
    <ExpertConversation
      key={JSON.stringify([props.target, props.draftId])}
      {...props}
    />
  );
}

function ExpertConversation({
  target,
  name,
  reference,
  onDraftCreated,
  draftId,
  onDraftBusyChange,
}: Props) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [metricCatalog, setMetricCatalog] = useState<Record<string, string>>(
    {},
  );
  const [threadId, setThreadId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [reload, setReload] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<unknown>(null);
  const [retryPath, setRetryPath] = useState<string | null>(null);
  const [recoverThread, setRecoverThread] = useState<string | null>(null);
  const pending = useRef<PendingDraft | null>(null);
  const recovered = useRef(false);
  const applying = useRef(false);
  const mounted = useRef(false);
  const busyCallback = useRef(onDraftBusyChange);
  busyCallback.current = onDraftBusyChange;
  const createdCallback = useRef(onDraftCreated);
  createdCallback.current = onDraftCreated;
  const path = threadId ? `design-drafts/${threadId}/draft.json` : null;
  const refreshFiles = useCallback(() => setReload((value) => value + 1), []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current) busyCallback.current?.(false);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { agent_id, metrics } = await amoebaDesignApi.expert(target);
        const threads = (await octopThreadsApi.list(agent_id)).filter(
          (thread) => thread.owned && thread.channel_type === "dashboard",
        );
        const pin = threadPin(agent_id, draftId);
        const saved = threads.find((thread) => thread.thread_id === pin);
        const current = draftId
          ? saved
          : saved ??
            threads.find((thread) => thread.is_active) ??
            threads.sort((a, b) => b.last_active - a.last_active)[0];
        if (!cancelled) {
          if (draftId && current) {
            const existing = pendingDraft(agent_id, draftId);
            if (existing?.threadId === current.thread_id) {
              pending.current = existing;
              recovered.current = true;
              busyCallback.current?.(true);
              setRecoverThread(current.thread_id);
            }
          }
          setMetricCatalog(metrics);
          setThreadId(current?.thread_id ?? null);
          setAgentId(agent_id);
        }
      } catch (cause) {
        if (!cancelled) setError(cause);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, draftId, target]);

  useEffect(() => {
    if (!agentId || !path) return;
    let cancelled = false;
    void workspaceApi
      .listAgentWorkspaceDirectory(
        agentId,
        path.slice(0, -"/draft.json".length),
      )
      .then(
        (rows) => {
          if (!cancelled)
            setPaths(rows.filter((row) => !row.is_dir).map((row) => row.path));
        },
        () => {
          if (!cancelled) setPaths([]);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [agentId, path, reload]);

  async function prepareSend(nextThread: string, text: string) {
    if (!agentId) throw new Error(t("amoeba.versions.expert.prepareError"));
    const directory = `design-drafts/${nextThread}`;
    const output = `${directory}/draft.json`;
    let currentReference = reference;
    if (draftId) {
      if (pending.current)
        throw new Error(t("amoeba.designExpert.pendingDraft"));
      const draft = await amoebaDesignApi.version(target, draftId);
      if (!mounted.current || draft.id !== draftId || draft.target !== target)
        throw new Error(t("amoeba.versions.expert.prepareError"));
      if (draft.published) {
        createdCallback.current(draft);
        throw new Error(t("amoeba.designExpert.published"));
      }
      currentReference = {
        config: draft.config,
        base_version_id: draft.base_version_id,
      };
      const job: PendingDraft = {
        threadId: nextThread,
        expectedConfig: draft.config,
        previousContent: null,
      };
      pending.current = job;
      recovered.current = false;
      threadPin(agentId, draftId, nextThread);
      setSubmissionError(null);
      busyCallback.current?.(true);
      try {
        await workspaceApi.mkdirWorkspaceDir(agentId, directory);
        job.previousContent = await readDraftContent(agentId, output);
        if (!mounted.current)
          throw new Error(t("amoeba.versions.expert.prepareError"));
        pendingDraft(agentId, draftId, job);
      } catch (cause) {
        pending.current = null;
        if (mounted.current) busyCallback.current?.(false);
        throw cause;
      }
    } else {
      await workspaceApi.mkdirWorkspaceDir(agentId, directory);
    }
    return [
      text,
      t(
        draftId
          ? "amoeba.designExpert.boundInstructions"
          : "amoeba.designExpert.instructions",
        {
          name,
          path: output,
          reference: JSON.stringify(currentReference),
          interpolation: { escapeValue: false },
        },
      ),
      ...(target === "frame"
        ? []
        : [
            t("amoeba.designExpert.metricCatalog", {
              metrics: JSON.stringify(metricCatalog),
              interpolation: { escapeValue: false },
            }),
          ]),
    ].join("\n\n");
  }

  function handleDraftCreated(draft: DesignVersion) {
    if (draft.target === target && (!draftId || draft.id === draftId))
      createdCallback.current(draft);
  }

  const applyBoundDraft = useCallback(
    async (finishedThread: string, apply = true) => {
      const job = pending.current;
      if (
        !agentId ||
        !draftId ||
        job?.threadId !== finishedThread ||
        applying.current
      )
        return;
      const output = `design-drafts/${finishedThread}/draft.json`;
      applying.current = true;
      setRetryPath(null);
      setSubmitting(true);
      setSubmissionError(null);
      try {
        const content = await readDraftContent(agentId, output);
        if (!mounted.current) return;
        if (content === null || content === job.previousContent) {
          pending.current = null;
          pendingDraft(agentId, draftId, null);
          busyCallback.current?.(false);
          return;
        }
        if (!apply) {
          setSubmissionError(new Error(t("amoeba.designExpert.reviewOutput")));
          setRetryPath(output);
          return;
        }
        const version = await amoebaDesignApi.submitExpertDraft(
          agentId,
          output,
          {
            draft_id: draftId,
            expected_config: job.expectedConfig,
          },
        );
        if (version.target !== target || version.id !== draftId)
          throw new Error("Unexpected design draft");
        pendingDraft(agentId, draftId, null);
        if (!mounted.current) return;
        createdCallback.current(version);
        pending.current = null;
        busyCallback.current?.(false);
      } catch (cause) {
        if (mounted.current) {
          setSubmissionError(cause);
          setRetryPath(output);
        }
      } finally {
        applying.current = false;
        if (mounted.current) setSubmitting(false);
      }
    },
    [agentId, draftId, t, target],
  );

  const handleTurnFinished = useCallback(
    (finishedThread: string, completed: boolean, rejected?: boolean) => {
      refreshFiles();
      if (
        rejected &&
        agentId &&
        draftId &&
        pending.current?.threadId === finishedThread
      ) {
        pending.current = null;
        pendingDraft(agentId, draftId, null);
        busyCallback.current?.(false);
        return;
      }
      if (completed && !recovered.current) void applyBoundDraft(finishedThread);
      else if (pending.current?.threadId === finishedThread)
        setRecoverThread(finishedThread);
    },
    [agentId, applyBoundDraft, draftId, refreshFiles],
  );

  useEffect(() => {
    if (!recoverThread || !agentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function inspect(agent: string, thread: string) {
      try {
        const threads = await octopThreadsApi.list(agent);
        if (cancelled) return;
        const current = threads.find((item) => item.thread_id === thread);
        if (current?.turn_active || current?.awaiting_user) {
          timer = setTimeout(() => void inspect(agent, thread), 2000);
          return;
        }
        setRecoverThread(null);
        await applyBoundDraft(thread, false);
      } catch (cause) {
        if (!cancelled) {
          setSubmissionError(cause);
          setRecoverThread(null);
          setRetryPath(`design-drafts/${thread}/draft.json`);
        }
      }
    }
    void inspect(agentId, recoverThread);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [agentId, applyBoundDraft, recoverThread]);

  async function retryBoundDraft(thread: string) {
    if (!agentId || applying.current) return;
    try {
      const threads = await octopThreadsApi.list(agentId);
      const current = threads.find((item) => item.thread_id === thread);
      if (!current?.owned || current.turn_active || current.awaiting_user)
        throw new Error(t("amoeba.designExpert.pendingDraft"));
      await applyBoundDraft(thread);
    } catch (cause) {
      if (mounted.current) setSubmissionError(cause);
    }
  }

  async function submitDraft() {
    if (!agentId || !path) return;
    setSubmitting(true);
    setSubmissionError(null);
    try {
      handleDraftCreated(
        await amoebaDesignApi.submitExpertDraft(agentId, path),
      );
    } catch (cause) {
      setSubmissionError(cause);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      className={styles.panel}
      aria-label={t("amoeba.designExpert.title")}
    >
      {error ? (
        <Alert
          type="warning"
          message={apiErrorMessage(
            error,
            t("amoeba.versions.expert.provisionError"),
            t,
          )}
          action={
            <Button
              size="small"
              onClick={() => {
                setError(null);
                setAttempt(attempt + 1);
              }}
            >
              {t("amoeba.versions.expert.retry")}
            </Button>
          }
        />
      ) : agentId ? (
        <>
          {threadId && (
            <div className={styles.draftFiles}>
              {!draftId &&
                paths.some((file) => file.replace(/^\//, "") === path) && (
                  <Button
                    type="primary"
                    size="small"
                    icon={<FileCheck2 size={14} />}
                    loading={submitting}
                    onClick={() => void submitDraft()}
                  >
                    {t("amoeba.designExpert.submit")}
                  </Button>
                )}
              <Button
                type="text"
                size="small"
                icon={<RefreshCw size={14} />}
                onClick={refreshFiles}
              >
                {t("amoeba.versions.expert.refreshFiles")}
              </Button>
            </div>
          )}
          {submissionError && (
            <Alert
              type="error"
              message={apiErrorMessage(
                submissionError,
                t("amoeba.designExpert.submitError"),
                t,
              )}
              action={
                retryPath && threadId ? (
                  <>
                    <Button
                      size="small"
                      onClick={() => void retryBoundDraft(threadId)}
                    >
                      {t("amoeba.designExpert.submit")}
                    </Button>
                    <Button
                      size="small"
                      onClick={() => {
                        pending.current = null;
                        if (draftId) pendingDraft(agentId, draftId, null);
                        setRetryPath(null);
                        setSubmissionError(null);
                        busyCallback.current?.(false);
                      }}
                    >
                      {t("amoeba.designExpert.discardOutput")}
                    </Button>
                  </>
                ) : undefined
              }
            />
          )}
          <div className={styles.chat}>
            <Suspense fallback={<Spin size="small" />}>
              <BoardEmbeddedChat
                agentId={agentId}
                threadId={threadId}
                onThreadChange={(id) => {
                  if (pending.current && pending.current.threadId !== id)
                    return;
                  setThreadId(id);
                  threadPin(agentId, draftId, id);
                }}
                prepareSend={prepareSend}
                designDraftId={draftId}
                onTurnFinished={handleTurnFinished}
                additionalFilePaths={paths.filter(
                  (file) => file.replace(/^\//, "") === path,
                )}
                onDesignDraftCreated={handleDraftCreated}
                boundDesignPath={draftId ? retryPath : undefined}
                onSubmitBoundDesign={
                  draftId
                    ? async (file) => {
                        if (file === retryPath && threadId)
                          await retryBoundDraft(threadId);
                      }
                    : undefined
                }
              />
            </Suspense>
          </div>
        </>
      ) : (
        <Spin
          size="small"
          aria-label={t("amoeba.versions.expert.provisioning")}
        />
      )}
    </section>
  );
}
