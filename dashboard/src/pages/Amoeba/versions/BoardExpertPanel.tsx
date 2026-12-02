import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useRef,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { Alert, Button, Spin } from "antd";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { amoebaVersionsApi } from "../../../api/modules/amoebaVersions";
import {
  octopThreadsApi,
  type OctopThread,
} from "../../../api/modules/octopThreads";
import { workspaceApi } from "../../../api/modules/workspace";
import { userCan } from "../../../utils/permissions";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { apiErrorMessage, isNotFoundApiError } from "../../../utils/apiError";
import SubmitBoardVersion from "./SubmitBoardVersion";
import { BoardIconButton } from "./BoardIconButton";
import styles from "./BoardExpertPanel.module.less";

const BoardEmbeddedChat = lazy(() =>
  import("../../Chat").then(({ BoardEmbeddedChat }) => ({
    default: BoardEmbeddedChat,
  })),
);
const localeRoot = "amoeba.versions.expert";

type PanelProps = {
  toolbarSlot: HTMLElement | null;
  onSubmitted: (id: string) => void;
  reference:
    | { id: null; name: string }
    | { id: string; name: string; source: string };
};

type Draft = { path: string; name: string; base?: string };
const draftKey = (agentId: string) => `octop:amoeba:working-drafts:${agentId}`;

function readDrafts(agentId: string): Record<string, Draft> {
  try {
    return (
      JSON.parse(window.localStorage.getItem(draftKey(agentId)) ?? "{}") ?? {}
    );
  } catch {
    return {};
  }
}

function readPinnedThread(key: string, agentId: string): string | null {
  try {
    const pins = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    return typeof pins?.[agentId] === "string" ? pins[agentId] : null;
  } catch {
    return null;
  }
}

function pinThread(key: string, agentId: string, threadId: string | null) {
  try {
    const current = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    const pins = { ...current };
    if (threadId) pins[agentId] = threadId;
    else delete pins[agentId];
    window.localStorage.setItem(key, JSON.stringify(pins));
  } catch {
    // The current chat can still proceed.
  }
}

function findMaintenanceThread(rows: OctopThread[], pinned: string | null) {
  const owned = rows.filter(
    (row) => row.owned === true && row.channel_type === "dashboard",
  );
  return (
    (
      owned.find((row) => row.thread_id === pinned) ??
      owned.find((row) => row.is_active) ??
      owned.sort((left, right) => right.last_active - left.last_active)[0]
    )?.thread_id ?? null
  );
}

export default function BoardExpertPanel(props: PanelProps) {
  const user = useCurrentUser();
  if (!user || !userCan(user, "amoeba_edit")) return null;
  return <ProvisionedExpert key={user.id} userId={user.id} {...props} />;
}

function ProvisionedExpert({
  userId,
  ...props
}: PanelProps & { userId: number }) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<{
    agentId: string;
    threadId: string | null;
  } | null>(null);
  const [prepareError, setPrepareError] = useState<unknown>(null);
  const pinKey = `octop:amoeba:maintenance:${userId}`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { agent_id: agentId } =
          await amoebaVersionsApi.ensureMaintenanceExpert();
        if (cancelled) return;
        const threads = await octopThreadsApi.list(agentId);
        if (cancelled) return;
        const threadId = findMaintenanceThread(
          threads,
          readPinnedThread(pinKey, agentId),
        );
        if (threadId) pinThread(pinKey, agentId, threadId);
        setSession({ agentId, threadId });
      } catch (error) {
        if (!cancelled) setPrepareError(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, pinKey]);

  return (
    <section className={styles.panel} aria-label={t(`${localeRoot}.title`)}>
      {prepareError ? (
        <Alert
          type="warning"
          message={apiErrorMessage(
            prepareError,
            t(`${localeRoot}.provisionError`),
            t,
          )}
          action={
            <Button
              size="small"
              onClick={() => {
                setPrepareError(null);
                setAttempt((value) => value + 1);
              }}
            >
              {t(`${localeRoot}.retry`)}
            </Button>
          }
        />
      ) : session ? (
        <ExpertConversation
          key={session.agentId}
          agentId={session.agentId}
          threadId={session.threadId}
          onThreadChange={(threadId) => {
            pinThread(pinKey, session.agentId, threadId);
            setSession({ agentId: session.agentId, threadId });
          }}
          {...props}
        />
      ) : (
        <Spin size="small" aria-label={t(`${localeRoot}.provisioning`)} />
      )}
    </section>
  );
}

function ExpertConversation({
  agentId,
  threadId,
  onThreadChange,
  onSubmitted,
  reference,
  toolbarSlot,
}: PanelProps & {
  agentId: string;
  threadId: string | null;
  onThreadChange: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const readyReferences = useRef(new Set<string>());
  const [submitting, setSubmitting] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    readDrafts(agentId),
  );
  const draft = threadId ? drafts[threadId] : undefined;
  function remember(thread: string, value?: Draft) {
    setDrafts((previous) => {
      const next = { ...previous };
      if (value) next[thread] = value;
      else delete next[thread];
      try {
        window.localStorage.setItem(draftKey(agentId), JSON.stringify(next));
      } catch {
        /* Keep the current session usable. */
      }
      return next;
    });
  }

  const [fileReload, reloadFiles] = useState(0);
  const [files, setFiles] = useState<{
    threadId: string;
    paths: string[];
  } | null>(null);
  const refreshFiles = useCallback(() => reloadFiles((n) => n + 1), []);
  const [fileError, setFileError] = useState<string | null>(null);
  useEffect(() => {
    if (!threadId) return;
    let cancelled = false;
    setFileError(null);
    void workspaceApi
      .listAgentWorkspaceDirectory(agentId, `board-maintenance/${threadId}`)
      .then(
        (rows) => {
          if (!cancelled) {
            setFiles({
              threadId,
              paths: rows
                .filter((row) => !row.is_dir && /\.tsx$/i.test(row.path))
                .map((row) => row.path),
            });
          }
        },
        (error: unknown) => {
          if (cancelled) return;
          setFiles({ threadId, paths: [] });
          if (!isNotFoundApiError(error)) {
            setFileError(
              apiErrorMessage(error, t(`${localeRoot}.fileError`), t),
            );
          }
        },
      );
    return () => {
      cancelled = true;
    };
  }, [agentId, fileReload, t, threadId]);

  const prepareSend = async (targetThreadId: string, text: string) => {
    const directory = `board-maintenance/${targetThreadId}`;
    const referenceDirectory = `${directory}/references`;
    const referencePath = (id: string) =>
      `${referenceDirectory}/${encodeURIComponent(id)}.tsx`;
    try {
      const { versions } = await amoebaVersionsApi.list();
      const sources = new Map(versions.map((v) => [v.id, v.name]));
      if (reference.id !== null) sources.set(reference.id, reference.name);
      const missing = [...sources.keys()].filter(
        (id) => !readyReferences.current.has(referencePath(id)),
      );
      if (missing.length) {
        await workspaceApi.mkdirWorkspaceDir(agentId, referenceDirectory);
        for (const id of missing) {
          const source =
            reference.id === id
              ? reference.source
              : (await amoebaVersionsApi.get(id)).source;
          const path = referencePath(id);
          await workspaceApi.createWorkspaceFile(agentId, path, source);
          readyReferences.current.add(path);
        }
      } else if (!sources.size) {
        await workspaceApi.mkdirWorkspaceDir(agentId, directory);
      }

      let working = drafts[targetThreadId];
      if (!working) {
        const name =
          "V" +
          (1 +
            Math.max(
              2,
              ...versions.map(
                (v) => Number(/^V(\d+)\b/i.exec(v.name)?.[1]) || 0,
              ),
            ));
        const token = Array.from(
          crypto.getRandomValues(new Uint8Array(12)),
          (n) => n.toString(16).padStart(2, "0"),
        ).join("");
        working = { name, path: `${directory}/${name}-${token}.tsx` };
        remember(targetThreadId, working);
      }
      const catalog = versions
        .map((v) => `${v.name} — ${referencePath(v.id)}`)
        .join("\n");
      const view =
        reference.id === null
          ? t(`${localeRoot}.builtinReferenceInstruction`)
          : t(`${localeRoot}.savedReferenceInstruction`, {
              name: reference.name,
              path: referencePath(reference.id),
            });
      const task = t(`${localeRoot}.conversationInstruction`, {
        name: working.name,
        path: working.path,
        catalog,
      });
      const base = working.base
        ? t(`${localeRoot}.existingBaseInstruction`, { base: working.base })
        : "";
      return [text, view, task, base].filter(Boolean).join("\n\n");
    } catch (error) {
      throw new Error(
        apiErrorMessage(error, t(`${localeRoot}.prepareError`), t),
      );
    }
  };

  function finishDraft(id: string, path?: string) {
    if (threadId && draft && path?.replace(/^\//, "") === draft.path)
      remember(threadId);
    setSubmitting(false);
    onSubmitted(id);
  }

  return (
    <>
      {toolbarSlot &&
        createPortal(
          <BoardIconButton
            icon={<RefreshCw size={16} />}
            label={t(`${localeRoot}.refreshFiles`)}
            disabled={!threadId}
            onClick={refreshFiles}
          />,
          toolbarSlot,
        )}
      {draft &&
        files?.threadId === threadId &&
        files.paths.some((p) => p.replace(/^\//, "") === draft.path) && (
          <Button
            className={styles.submitDraft}
            size="small"
            type="primary"
            onClick={() => setSubmitting(true)}
          >
            {t(`${localeRoot}.submitDraft`, { name: draft.name })}
          </Button>
        )}
      {draft && submitting && (
        <SubmitBoardVersion
          agentId={agentId}
          path={draft.path}
          onClose={() => setSubmitting(false)}
          onCreated={(v) => finishDraft(v.id, draft.path)}
        />
      )}
      {fileError && <Alert type="warning" message={fileError} />}
      <div className={styles.chat}>
        <Suspense fallback={<Spin size="small" />}>
          <BoardEmbeddedChat
            agentId={agentId}
            threadId={threadId}
            onThreadChange={onThreadChange}
            prepareSend={prepareSend}
            onTurnFinished={refreshFiles}
            additionalFilePaths={
              files?.threadId === threadId ? files?.paths : undefined
            }
            onBoardVersionSubmitted={finishDraft}
          />
        </Suspense>
      </div>
    </>
  );
}
