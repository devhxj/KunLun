import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Alert, App, Button, Grid, Spin } from "antd";
import {
  ArrowLeft,
  Code2,
  Layers,
  LogOut,
  MessageSquare,
  Star,
} from "lucide-react";
import { EditOutlined } from "@ant-design/icons";
import { useSize } from "ahooks";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import {
  amoebaVersionsApi,
  type BoardVersion,
  type BoardVersionMeta,
} from "../../../api/modules/amoebaVersions";
import { userCan } from "../../../utils/permissions";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { beginPointerDragSession } from "../../../hooks/usePointerDragSession";
import { apiErrorMessage } from "../../../utils/apiError";
import { BOARD_SDK_VERSION } from "./constants";
import { BoardVersionDialogs } from "./BoardVersionDialogs";
import { BoardIconButton } from "./BoardIconButton";
import { BoardPeriodProvider } from "../BoardPeriod";
import boardStyles from "../index.module.less";
import styles from "./BoardHost.module.less";

const BuiltinBoard = lazy(() => import("../index"));
const BoardExpertPanel = lazy(() => import("./BoardExpertPanel"));
const BUILTIN = "builtin";

type RunningBoard = {
  version: BoardVersion;
  View: ComponentType;
};

class BoardErrorBoundary extends Component<
  {
    children: ReactNode;
    onError: (error: Error) => void;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function RenderedBoard({
  board,
  onRendered,
}: {
  board: RunningBoard;
  onRendered: (board: RunningBoard) => void;
}) {
  useEffect(() => onRendered(board), [board, onRendered]);
  return <board.View />;
}

function compatible(version: BoardVersionMeta) {
  return version.sdk_version === BOARD_SDK_VERSION;
}

function isBundledPreset(version: BoardVersionMeta) {
  const digest = version.source_sha256.slice(0, 24);
  return (
    version.created_by === null &&
    (version.id === `v2-${digest}` || version.id === `v3-${digest}`)
  );
}

function checkExecutionAllowed() {
  try {
    // Compile an empty function to detect a CSP that prohibits dynamic code.
    // No board code is evaluated by this check.
    new Function();
    return true;
  } catch {
    return false;
  }
}

export default function BoardHost() {
  return (
    <BoardPeriodProvider>
      <BoardEditor />
    </BoardPeriodProvider>
  );
}

function BoardEditor() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const canEdit = userCan(useCurrentUser(), "amoeba_edit");
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const requested = canEdit ? params.get("version") : null;
  const narrow = Grid.useBreakpoint().lg === false;
  const [editing, setEditing] = useState(Boolean(requested));
  const [expertOpen, setExpertOpen] = useState(false);
  const [expertActions, setExpertActions] = useState<HTMLDivElement | null>(
    null,
  );
  const [active, setActive] = useState<BoardVersion | null | undefined>();
  const [listedActive, setListedActive] = useState<string | null>();
  const [versions, setVersions] = useState<BoardVersionMeta[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [running, setRunning] = useState<RunningBoard | null>(null);
  const [renderedBoard, setRenderedBoard] = useState<RunningBoard | null>(null);
  const [firstLoad, setFirstLoad] = useState(true);
  const [executionAllowed, setExecutionAllowed] = useState<boolean | null>(
    null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accessError, setAccessError] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [review, setReview] = useState<BoardVersion | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [publish, setPublish] = useState<{ id: string | null } | null>(null);
  const initialUrl = useRef(requested);
  const lastLocationKey = useRef(location.key);
  const localNavigation = useRef(false);
  const runRequest = useRef(0);
  const listRequest = useRef(0);
  const reviewRequest = useRef(0);
  const editEntry = useRef<HTMLButtonElement>(null);
  const exitEntry = useRef<HTMLButtonElement>(null);
  const expertEntry = useRef<HTMLButtonElement>(null);
  const expertClose = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  const showError = useCallback(
    (error: unknown) => {
      message.error(
        apiErrorMessage(error, t("amoeba.versions.requestFailed"), t),
      );
    },
    [message, t],
  );

  const openReview = useCallback(
    (id: string) => {
      const request = ++reviewRequest.current;
      setReviewId(id);
      setReviewError(null);
      setReview(null);
      void amoebaVersionsApi.get(id).then(
        (version) => {
          if (request === reviewRequest.current) {
            setReview(version);
            setVersions((previous) =>
              previous.some((entry) => entry.id === version.id)
                ? previous
                : [version, ...previous],
            );
          }
        },
        (error) => {
          if (request === reviewRequest.current) {
            setReviewError(
              apiErrorMessage(error, t("amoeba.versions.requestFailed"), t),
            );
          }
        },
      );
    },
    [t],
  );

  const refreshList = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const result = await amoebaVersionsApi.list();
      if (request !== listRequest.current) return;
      setVersions(result.versions);
      setListedActive(result.active_id);
    } catch (error) {
      if (request === listRequest.current) showError(error);
    }
  }, [showError]);

  const runVersion = useCallback(
    async (version: BoardVersion, request: number) => {
      try {
        if (!compatible(version)) {
          throw new Error(t("amoeba.versions.incompatible"));
        }
        if (!checkExecutionAllowed()) {
          throw new EvalError(t("amoeba.versions.cspBlocked"));
        }
        const { loadBoardModule } = await import("./loader");
        if (request !== runRequest.current) return;
        const { default: View } = await loadBoardModule(
          version.source,
          version.sdk_version,
          version.source_sha256,
        );
        if (request === runRequest.current) {
          setRunning({ version, View });
          setLoadError(null);
          setExecutionAllowed(true);
        }
      } catch (error) {
        if (request !== runRequest.current) return;
        if (error instanceof EvalError) setExecutionAllowed(false);
        setRunning(null);
        setLoadError(error instanceof Error ? error.message : String(error));
      } finally {
        if (request === runRequest.current) setFirstLoad(false);
      }
    },
    [t],
  );

  useEffect(() => {
    let cancelled = false;
    const request = ++runRequest.current;
    const initialVersion = initialUrl.current;
    setAccessError(false);
    setLoadError(null);
    if (initialVersion) {
      setSelected(initialVersion);
      setFirstLoad(false);
      if (initialVersion !== BUILTIN) openReview(initialVersion);
    }

    void amoebaVersionsApi.active().then(
      ({ version }) => {
        if (cancelled) return;
        setActive(version);
        if (request !== runRequest.current) return;
        if (!initialVersion && version) {
          void runVersion(version, request);
        } else {
          setFirstLoad(false);
        }
      },
      (error: unknown) => {
        if (cancelled) return;
        const detail = error instanceof Error ? error.message : String(error);
        if (
          detail === "Unauthorized" ||
          /^Request failed: (401|403)\b/.test(detail)
        ) {
          setAccessError(true);
        } else {
          setLoadError(detail);
        }
        setFirstLoad(false);
      },
    );
    return () => {
      cancelled = true;
      runRequest.current += 1;
      reviewRequest.current += 1;
    };
  }, [openReview, runVersion]);

  useEffect(() => {
    if (!editing || !canEdit) return;
    void refreshList();
    return () => {
      listRequest.current += 1;
    };
  }, [editing, canEdit, refreshList]);

  useEffect(() => {
    if (editing) {
      if (returnFocus.current) exitEntry.current?.focus();
    } else if (returnFocus.current) {
      editEntry.current?.focus();
      returnFocus.current = false;
    }
  }, [editing]);

  useEffect(() => {
    if (editing && narrow && expertOpen) expertClose.current?.focus();
  }, [editing, narrow, expertOpen]);

  const activeId =
    listedActive === undefined ? active?.id ?? null : listedActive;
  const selectedId = selected ?? activeId ?? BUILTIN;
  const chosen =
    versions.find((version) => version.id === selectedId) ??
    (selectedId === activeId ? active : undefined) ??
    (review?.id === selectedId ? review : undefined);
  useEffect(() => {
    if (editing && chosen && compatible(chosen) && executionAllowed === null) {
      setExecutionAllowed(checkExecutionAllowed());
    }
  }, [editing, chosen, executionAllowed]);

  useEffect(() => {
    if (lastLocationKey.current === location.key) return;
    lastLocationKey.current = location.key;
    if (localNavigation.current) {
      localNavigation.current = false;
      return;
    }
    const request = ++runRequest.current;
    ++reviewRequest.current;
    setReviewId(null);
    setReview(null);
    setLoadError(null);
    setFirstLoad(false);
    setSelected(requested);
    if (requested) {
      setEditing(true);
      if (requested === BUILTIN) {
        setRunning(null);
      } else {
        openReview(requested);
      }
    } else if (active) {
      void runVersion(active, request);
    } else {
      setRunning(null);
    }
  }, [location.key, requested, active, openReview, runVersion]);

  function writeVersionUrl(id: string | null, replace = false) {
    const next = new URLSearchParams(params);
    if (id) next.set("version", id);
    else next.delete("version");
    if (next.toString() === params.toString()) return;
    localNavigation.current = true;
    setParams(next, { replace });
  }

  function closeReview() {
    ++reviewRequest.current;
    setReviewId(null);
  }

  function selectVersion(id: string) {
    const request = ++runRequest.current;
    setFirstLoad(false);
    setSelected(id);
    writeVersionUrl(id);
    setLoadError(null);
    closeReview();
    if (id === BUILTIN) {
      setRunning(null);
    } else if (id === activeId && id === active?.id) {
      void runVersion(active, request);
    } else if (
      versions.some(
        (entry) => entry.id === id && !entry.archived && isBundledPreset(entry),
      )
    ) {
      // Bundled presets have content-derived IDs. Submitted drafts use ULIDs.
      setFirstLoad(true);
      void amoebaVersionsApi.get(id).then(
        (version) => {
          if (request !== runRequest.current) return;
          if (
            version.id !== id ||
            version.archived ||
            !isBundledPreset(version)
          ) {
            setFirstLoad(false);
            void refreshList();
            openReview(id);
            return;
          }
          void runVersion(version, request);
        },
        (error) => {
          if (request !== runRequest.current) return;
          setFirstLoad(false);
          showError(error);
        },
      );
    } else {
      openReview(id);
    }
  }

  async function publishVersion(id: string | null) {
    try {
      const { version } = await amoebaVersionsApi.publish(id);
      ++listRequest.current;
      setActive(version);
      setListedActive(version?.id ?? null);
      setPublish(null);
      if (!version) {
        ++runRequest.current;
        setRunning(null);
        setLoadError(null);
      }
      message.success(t("amoeba.versions.published"));
    } catch (error) {
      showError(error);
    }
  }

  function updateVersion(version: BoardVersionMeta) {
    setVersions((previous) =>
      previous.map((entry) => (entry.id === version.id ? version : entry)),
    );
  }

  function exitEditing() {
    closeReview();
    setEditing(false);
    setExpertOpen(false);
    if (requested) writeVersionUrl(null, true);
    returnFocus.current = true;
  }

  const renderError = useCallback((error: Error) => {
    setLoadError(error.message);
    setRunning(null);
  }, []);

  const builtinName = t("amoeba.versions.builtin");
  const editorName = t("amoeba.versions.expertLabel");
  const showEditor = canEdit && editing && !accessError;
  const bodyRef = useRef<HTMLDivElement>(null);
  const expertRef = useRef<HTMLElement>(null);
  const endResize = useRef<(() => void) | null>(null);
  const [expertWidth, setExpertWidth] = useState<number>();
  const bodyWidth = useSize(bodyRef)?.width ?? 0;
  const maxExpertWidth = Math.floor(bodyWidth * 0.65);
  const minExpertWidth = Math.min(340, maxExpertWidth);
  const clampExpertWidth = (width: number) =>
    Math.min(maxExpertWidth, Math.max(minExpertWidth, width));
  const displayedExpertWidth = clampExpertWidth(
    expertWidth ?? Math.min(480, Math.round(bodyWidth * 0.34)),
  );

  useEffect(() => () => endResize.current?.(), [showEditor, narrow]);

  function startExpertResize(event: PointerEvent<HTMLDivElement>) {
    const panel = expertRef.current;
    if (event.button !== 0 || !panel || endResize.current) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.focus({ preventScroll: true });
    const startX = event.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    let width = startWidth;
    endResize.current = beginPointerDragSession({
      pointerId: event.pointerId,
      target: handle,
      cursor: "col-resize",
      onMove: (clientX) => {
        width = clampExpertWidth(startWidth + startX - clientX);
        panel.style.flexBasis = `${width}px`;
        handle.setAttribute("aria-valuenow", String(Math.round(width)));
      },
      onEnd: () => {
        endResize.current = null;
        if (width !== startWidth) setExpertWidth(width);
      },
    });
  }

  function resizeExpertWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: displayedExpertWidth + 24,
      ArrowRight: displayedExpertWidth - 24,
      Home: minExpertWidth,
      End: maxExpertWidth,
    };
    if (!Object.hasOwn(steps, event.key)) return;
    event.preventDefault();
    setExpertWidth(clampExpertWidth(steps[event.key]));
  }

  const resizeLabel = t("amoeba.versions.resizeExpertPanel");
  const showRunning = running && selected !== BUILTIN;
  const displayedId = showRunning ? running.version.id : BUILTIN;
  const displayedName = showRunning ? running.version.name : builtinName;
  const canPublish = Boolean(
    (active !== undefined || listedActive !== undefined) &&
      selectedId !== (activeId ?? BUILTIN) &&
      (selectedId === BUILTIN ||
        (chosen &&
          !chosen.archived &&
          compatible(chosen) &&
          executionAllowed === true &&
          !loadError &&
          running &&
          renderedBoard === running &&
          running.version.id === selectedId &&
          running.version.source_sha256 === chosen.source_sha256)),
  );
  const loading = t("common.loading");
  const expert = showEditor && (
    <Suspense fallback={<Spin aria-label={loading} />}>
      <BoardExpertPanel
        onSubmitted={selectVersion}
        toolbarSlot={expertActions}
        reference={
          showRunning ? running.version : { id: null, name: builtinName }
        }
      />
    </Suspense>
  );

  return (
    <div className={styles.host}>
      {showEditor && (
        <div
          className={styles.toolbar}
          role="group"
          aria-label={t("amoeba.versions.manage")}
        >
          <strong className={styles.selection} title={displayedName}>
            {t("amoeba.versions.viewing", { name: displayedName })}
          </strong>
          <div className={styles.toolbarActions}>
            <div ref={setExpertActions} className={styles.toolbarSlot} />
            <BoardIconButton
              label={t("amoeba.versions.viewSource")}
              icon={<Code2 size={16} />}
              disabled={selectedId === BUILTIN}
              onClick={() => openReview(selectedId)}
            />
            <BoardIconButton
              label={t("amoeba.versions.setDefault")}
              icon={<Star size={16} />}
              type="primary"
              disabled={!canPublish}
              onClick={() =>
                setPublish({ id: selectedId === BUILTIN ? null : selectedId })
              }
            />
            <BoardIconButton
              label={t("amoeba.versions.manage")}
              icon={<Layers size={16} />}
              onClick={() => setManageOpen(true)}
            />
            {narrow && (
              <BoardIconButton
                label={editorName}
                icon={<MessageSquare size={16} />}
                ref={expertEntry}
                aria-controls="amoeba-board-expert"
                aria-expanded={expertOpen}
                onClick={() => setExpertOpen(true)}
              />
            )}
            <BoardIconButton
              ref={exitEntry}
              label={t("amoeba.versions.exitEdit")}
              icon={<LogOut size={16} />}
              onClick={exitEditing}
            />
          </div>
        </div>
      )}
      {!accessError &&
        (loadError || (showEditor && executionAllowed === false)) && (
          <Alert
            className={styles.notice}
            type="warning"
            showIcon
            message={
              executionAllowed === false
                ? t("amoeba.versions.cspBlocked")
                : t("amoeba.versions.fallback")
            }
            description={
              canEdit && executionAllowed !== false ? loadError : undefined
            }
          />
        )}
      <div className={styles.body} ref={bodyRef}>
        <div className={styles.board}>
          {accessError ? (
            <Alert
              className={styles.notice}
              type="error"
              showIcon
              message={t("amoeba.versions.accessDenied")}
            />
          ) : firstLoad ? (
            <Spin className={styles.loading} aria-label={loading} />
          ) : (
            <Suspense
              fallback={
                <Spin className={styles.loading} aria-label={loading} />
              }
            >
              {showRunning && running ? (
                <div className={boardStyles.page}>
                  <div className={styles.remote}>
                    <BoardErrorBoundary
                      key={running.version.id}
                      onError={renderError}
                    >
                      <RenderedBoard
                        board={running}
                        onRendered={setRenderedBoard}
                      />
                    </BoardErrorBoundary>
                  </div>
                </div>
              ) : (
                <BuiltinBoard />
              )}
            </Suspense>
          )}
        </div>
        {showEditor && !narrow && (
          <div
            className={styles.expertResize}
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={resizeLabel}
            aria-controls="amoeba-board-expert"
            aria-valuemin={minExpertWidth}
            aria-valuemax={maxExpertWidth}
            aria-valuenow={displayedExpertWidth}
            title={resizeLabel}
            onPointerDown={startExpertResize}
            onKeyDown={resizeExpertWithKeyboard}
          />
        )}
        {showEditor && (
          <aside
            ref={expertRef}
            id="amoeba-board-expert"
            className={styles.expert}
            aria-label={editorName}
            hidden={narrow && !expertOpen}
            style={
              !narrow && bodyWidth
                ? { flexBasis: displayedExpertWidth }
                : undefined
            }
          >
            {narrow && (
              <div className={styles.expertHeader}>
                <strong>{editorName}</strong>
                <BoardIconButton
                  label={t("amoeba.versions.returnToBoard")}
                  icon={<ArrowLeft size={16} />}
                  ref={expertClose}
                  onClick={() => {
                    setExpertOpen(false);
                    expertEntry.current?.focus();
                  }}
                />
              </div>
            )}
            <div className={styles.expertBody}>{expert}</div>
          </aside>
        )}
      </div>
      {canEdit && !showEditor && !accessError && (
        <Button
          ref={editEntry}
          type="primary"
          size="large"
          aria-label={t("amoeba.versions.edit")}
          icon={<EditOutlined />}
          className={styles.editEntry}
          onClick={() => {
            returnFocus.current = true;
            setEditing(true);
            setExpertOpen(true);
          }}
        >
          {t("amoeba.versions.edit")}
        </Button>
      )}
      {showEditor && (
        <BoardVersionDialogs
          reviewOpen={reviewId !== null}
          review={review}
          reviewError={reviewError}
          canRun={Boolean(
            review &&
              !review.archived &&
              compatible(review) &&
              executionAllowed === true,
          )}
          onCloseReview={closeReview}
          onRun={() => {
            if (!review || review.archived) return;
            setSelected(review.id);
            closeReview();
            void runVersion(review, ++runRequest.current);
          }}
          publish={
            publish && { ...publish, version: publish.id ? chosen : null }
          }
          onClosePublish={() => setPublish(null)}
          onPublish={(id) =>
            canPublish && id === (selectedId === BUILTIN ? null : selectedId)
              ? publishVersion(id)
              : Promise.resolve()
          }
          manageOpen={manageOpen}
          onCloseManage={() => setManageOpen(false)}
          versions={
            listedActive === undefined &&
            active &&
            !versions.some((v) => v.id === active.id)
              ? [active, ...versions]
              : versions
          }
          activeId={
            listedActive === undefined && active === undefined
              ? undefined
              : activeId
          }
          viewingId={
            !firstLoad && selectedId === displayedId
              ? showRunning
                ? running.version.id
                : null
              : undefined
          }
          onSwitch={(id) => {
            setManageOpen(false);
            setExpertOpen(false);
            selectVersion(id ?? BUILTIN);
          }}
          canPublish={canPublish}
          onRequestPublish={(id) => {
            setManageOpen(false);
            setPublish({ id });
          }}
          refreshList={refreshList}
          updateVersion={updateVersion}
        />
      )}
    </div>
  );
}
