import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Tooltip } from "antd";
import { message } from "@/utils/antdMessage";

import {
  Pencil,
  Save,
  ArrowDownToLine,
  RefreshCw,
  FileX,
  Eye,
  Code2,
  Share2,
  FileUp,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { probeAuthResource, request, requestBlob } from "../../../api/request";
import type { BoardVersion } from "../../../api/modules/amoebaVersions";
import {
  amoebaDesignApi,
  type DesignVersion,
} from "../../../api/modules/amoebaDesign";
import SharedBoardEditor from "../../../components/StaticBoard/SharedBoardEditor";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { apiErrorMessage, isNotFoundApiError } from "../../../utils/apiError";
import { userCan } from "../../../utils/permissions";
import { publicUrl } from "../../../utils/publicUrl";
import { saveBlobAsFile } from "../../../utils/saveBlobAsFile";
import FileViewer from "../../Agent/Workspace/components/FileViewer";
import { getDocKind } from "../../Agent/Workspace/utils/docKind";
import { isProbablyText } from "../../Agent/Workspace/utils/fileKind";
import { getMediaKind } from "../../Agent/Workspace/utils/mediaKind";
import { getModelKind } from "../../Agent/Workspace/utils/modelKind";
import SubmitBoardVersion from "../../Amoeba/versions/SubmitBoardVersion";
import { workspaceBoardSourcePath } from "../../Amoeba/versions/workspaceBoardSource";
import {
  getPreviewKind,
  previewNeedsFillLayout,
  defaultPreviewMode,
} from "../../Agent/Workspace/components/FilePreview";
import {
  canonicalizeDockFilePath,
  dockFileBasename,
  isHostAbsolutePath,
  normalizeDockFilePath,
  toWorkspaceApiPath,
} from "../utils/dockFilePath";
import styles from "../index.module.less";

interface FilePanelContentProps {
  agentId: string;
  /** Single workspace file path for this tab. */
  filePath: string;
  /** Lift toolbar actions into the shared dock shell (active tab only). */
  onActionsChange?: (actions: ReactNode | null) => void;
  onBoardVersionCreated?: (version: BoardVersion) => void;
  onDesignDraftCreated?: (draft: DesignVersion) => void;
  boundDesignPath?: string | null;
  onSubmitBoundDesign?: (path: string) => Promise<void>;
}

/**
 * Shared file viewer/editor body used by a dock file tab (write/edit/send
 * tool results and preview/download cards).
 */
export default function FilePanelContent({
  agentId,
  filePath,
  onActionsChange,
  onBoardVersionCreated,
  onDesignDraftCreated,
  boundDesignPath,
  onSubmitBoundDesign,
}: FilePanelContentProps) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const resolvedPath = normalizeDockFilePath(filePath);
  const [content, setContent] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [previewMode, setPreviewMode] = useState(true);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileMissing, setFileMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submittingBoard, setSubmittingBoard] = useState(false);
  const [submittingVersion, setSubmittingVersion] = useState(false);
  const [submittingDesign, setSubmittingDesign] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const docKind = resolvedPath ? getDocKind(resolvedPath) : null;
  const mediaKind = resolvedPath ? getMediaKind(resolvedPath) : null;
  const modelKind = resolvedPath ? getModelKind(resolvedPath) : null;
  const previewKind = resolvedPath ? getPreviewKind(resolvedPath) : null;
  const isText = resolvedPath ? isProbablyText(resolvedPath) : false;
  const showEditButton = isText && !fileMissing;
  const showShareBoard =
    /\.html?$/i.test(resolvedPath) &&
    userCan(user, "amoeba") &&
    !fileMissing &&
    !fileLoading &&
    !editMode;
  const showSubmitVersion =
    userCan(user, "amoeba_edit") &&
    Boolean(workspaceBoardSourcePath(agentId, resolvedPath)) &&
    !fileMissing &&
    !fileLoading &&
    !editMode &&
    !saving;
  const designPath = canonicalizeDockFilePath(resolvedPath, agentId);
  const showSubmitDesign =
    /^amdesign-\d+-[\w-]+$/.test(agentId) &&
    /^\/?design-drafts\/[\w-]+\/draft\.json$/.test(designPath) &&
    (!onSubmitBoundDesign ||
      boundDesignPath === designPath.replace(/^\//, "")) &&
    !fileMissing &&
    !fileLoading &&
    !editMode &&
    !saving;
  const submitDesign = useCallback(async () => {
    setSubmittingDesign(true);
    try {
      if (onSubmitBoundDesign) {
        await onSubmitBoundDesign(designPath.replace(/^\//, ""));
        return;
      }
      const draft = await amoebaDesignApi.submitExpertDraft(
        agentId,
        designPath,
      );
      if (onDesignDraftCreated) onDesignDraftCreated(draft);
      else {
        const query = new URLSearchParams({
          design: draft.target,
          draft: draft.id,
        });
        message.success(
          <>
            {t("amoeba.designExpert.created")}{" "}
            <a href={publicUrl(`/amoeba?${query}`)}>
              {t("amoeba.designExpert.open")}
            </a>
          </>,
        );
      }
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("amoeba.designExpert.submitError"), t),
      );
    } finally {
      setSubmittingDesign(false);
    }
  }, [agentId, designPath, onDesignDraftCreated, onSubmitBoundDesign, t]);
  const showPreviewToggle =
    isText &&
    previewKind !== null &&
    !editMode &&
    content !== "" &&
    !fileMissing;

  const apiFilePath = useMemo(
    () => toWorkspaceApiPath(resolvedPath),
    [resolvedPath],
  );

  useEffect(() => {
    if (!resolvedPath || !agentId) return;
    setEditMode(false);
    setPreviewMode(defaultPreviewMode(resolvedPath));
    setContent("");
    setFileMissing(false);
    setSubmittingBoard(false);
    setSubmittingVersion(false);

    let cancelled = false;
    setFileLoading(true);

    const finishOk = () => {
      if (!cancelled) {
        setFileMissing(false);
        setFileLoading(false);
      }
    };
    const finishError = (err: unknown) => {
      if (cancelled) return;
      setFileLoading(false);
      if (isNotFoundApiError(err)) {
        setFileMissing(true);
        return;
      }
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.readFailed", "读取失败"),
      );
    };

    // Text: load content. Unknown/binary: light existence probe (no body buffer).
    // Media/doc: viewers fetch themselves and surface 404 locally.
    if (isText) {
      request<{ content: string }>(
        `/agents/${agentId}/workspace/file?path=${encodeURIComponent(
          apiFilePath,
        )}`,
      )
        .then((r) => {
          if (!cancelled) {
            setContent(r.content);
            finishOk();
          }
        })
        .catch(finishError);
    } else if (mediaKind || docKind || modelKind) {
      finishOk();
    } else {
      probeAuthResource(
        `/agents/${agentId}/workspace/download?path=${encodeURIComponent(
          apiFilePath,
        )}`,
      )
        .then(() => finishOk())
        .catch(finishError);
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    resolvedPath,
    apiFilePath,
    agentId,
    isText,
    mediaKind,
    docKind,
    modelKind,
    refreshToken,
  ]);

  const refresh = useCallback(() => {
    setEditMode(false);
    setRefreshToken((n) => n + 1);
  }, []);

  const save = useCallback(async () => {
    if (!resolvedPath) return;
    setSaving(true);
    try {
      await request(
        `/agents/${agentId}/workspace/file?path=${encodeURIComponent(
          apiFilePath,
        )}`,
        { method: "PUT", body: JSON.stringify({ content }) },
      );
      message.success(t("workspace.saved", "已保存"));
      setEditMode(false);
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.saveFailed", "保存失败"),
      );
    } finally {
      setSaving(false);
    }
  }, [agentId, apiFilePath, content, resolvedPath, t]);

  const download = useCallback(async () => {
    if (!resolvedPath) return;
    try {
      const blob = await requestBlob(
        `/agents/${agentId}/workspace/download?path=${encodeURIComponent(
          apiFilePath,
        )}`,
      );
      await saveBlobAsFile(blob, dockFileBasename(resolvedPath) || "download");
    } catch (err: unknown) {
      if (isNotFoundApiError(err)) {
        setFileMissing(true);
        message.warning(
          t(
            "chat.dockFileMaybeDeleted",
            "该文件可能为处理过程中的临时文件，当前已经被删除。",
          ),
        );
        return;
      }
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.downloadFailed", "下载失败"),
      );
    }
  }, [agentId, apiFilePath, resolvedPath, t]);

  const bodyFill =
    !fileMissing &&
    (editMode ||
      docKind !== null ||
      modelKind !== null ||
      (previewMode && previewNeedsFillLayout(previewKind)));

  useLayoutEffect(() => {
    if (!onActionsChange) return;

    const actions = (
      <>
        {showPreviewToggle && (
          <Tooltip
            title={
              previewMode ? t("workspace.source", "源码") : t("common.preview")
            }
          >
            <button
              type="button"
              className={cx(
                styles.fileModalIconBtn,
                previewMode && styles.fileModalIconBtnActive,
              )}
              onClick={() => setPreviewMode((v) => !v)}
              aria-label={
                previewMode
                  ? t("workspace.source", "源码")
                  : t("common.preview")
              }
            >
              {previewMode ? (
                <Code2 size={16} strokeWidth={2} />
              ) : (
                <Eye size={16} strokeWidth={2} />
              )}
            </button>
          </Tooltip>
        )}
        <Tooltip title={t("common.refresh")}>
          <button
            type="button"
            className={styles.fileModalIconBtn}
            onClick={refresh}
            disabled={!resolvedPath || fileLoading}
            aria-label={t("common.refresh")}
          >
            <RefreshCw size={16} strokeWidth={2} />
          </button>
        </Tooltip>
        <Tooltip title={t("common.download")}>
          <button
            type="button"
            className={styles.fileModalIconBtn}
            onClick={() => void download()}
            disabled={fileMissing}
            aria-label={t("common.download")}
          >
            <ArrowDownToLine size={16} strokeWidth={2} />
          </button>
        </Tooltip>
        {showShareBoard && (
          <Tooltip title={t("amoeba.sharedBoards.submit")}>
            <button
              type="button"
              className={styles.fileModalIconBtn}
              onClick={() => setSubmittingBoard(true)}
              aria-label={t("amoeba.sharedBoards.submit")}
            >
              <Share2 size={16} strokeWidth={2} />
            </button>
          </Tooltip>
        )}
        {showSubmitVersion && (
          <Tooltip title={t("amoeba.versions.submit.action")}>
            <button
              type="button"
              className={styles.fileModalIconBtn}
              onClick={() => setSubmittingVersion(true)}
              aria-label={t("amoeba.versions.submit.action")}
            >
              <FileUp size={16} strokeWidth={2} />
            </button>
          </Tooltip>
        )}
        {showSubmitDesign && (
          <Tooltip title={t("amoeba.designExpert.submit")}>
            <button
              type="button"
              className={styles.fileModalIconBtn}
              onClick={() => void submitDesign()}
              disabled={submittingDesign}
              aria-label={t("amoeba.designExpert.submit")}
            >
              <FileUp size={16} strokeWidth={2} />
            </button>
          </Tooltip>
        )}
        {showEditButton &&
          (editMode ? (
            <Tooltip title={t("common.save")}>
              <button
                type="button"
                className={cx(
                  styles.fileModalIconBtn,
                  styles.fileModalIconBtnPrimary,
                )}
                onClick={() => void save()}
                disabled={saving}
                aria-label={t("common.save")}
              >
                <Save size={16} strokeWidth={2} />
              </button>
            </Tooltip>
          ) : (
            <Tooltip title={t("common.edit")}>
              <button
                type="button"
                className={styles.fileModalIconBtn}
                onClick={() => {
                  setPreviewMode(false);
                  setEditMode(true);
                }}
                aria-label={t("common.edit")}
              >
                <Pencil size={16} strokeWidth={2} />
              </button>
            </Tooltip>
          ))}
      </>
    );

    onActionsChange(actions);
  }, [
    onActionsChange,
    resolvedPath,
    showPreviewToggle,
    previewMode,
    refresh,
    download,
    save,
    fileLoading,
    fileMissing,
    showEditButton,
    showShareBoard,
    showSubmitVersion,
    showSubmitDesign,
    submitDesign,
    submittingDesign,
    editMode,
    saving,
    t,
  ]);

  useEffect(() => {
    return () => {
      onActionsChange?.(null);
    };
  }, [onActionsChange]);

  // Keep host-absolute tool paths for API I/O (virtual root_dir failback).
  // Only collapse relative / already-canonical keys for the viewer.
  const viewerPath = useMemo(() => {
    const n = normalizeDockFilePath(resolvedPath);
    if (isHostAbsolutePath(n)) return n;
    return canonicalizeDockFilePath(resolvedPath, agentId) || resolvedPath;
  }, [resolvedPath, agentId]);

  return (
    <div className={styles.filePanelBody}>
      {submittingVersion && showSubmitVersion && (
        <SubmitBoardVersion
          key={`${agentId}:${resolvedPath}`}
          agentId={agentId}
          path={resolvedPath}
          onClose={() => setSubmittingVersion(false)}
          onCreated={(version) => {
            setSubmittingVersion(false);
            if (onBoardVersionCreated) {
              onBoardVersionCreated(version);
            } else {
              message.success(
                <>
                  {t("amoeba.versions.submit.created")}{" "}
                  <a
                    href={publicUrl(
                      `/amoeba?version=${encodeURIComponent(version.id)}`,
                    )}
                  >
                    {t("amoeba.versions.submit.open")}
                  </a>
                </>,
              );
            }
          }}
        />
      )}
      {submittingBoard && (
        <SharedBoardEditor
          source={{
            filename: dockFileBasename(resolvedPath),
            read: () =>
              requestBlob(
                `/agents/${agentId}/workspace/download?path=${encodeURIComponent(
                  apiFilePath,
                )}`,
              ),
          }}
          onClose={() => setSubmittingBoard(false)}
          onSaved={() => {
            setSubmittingBoard(false);
            message.success(t("amoeba.sharedBoards.savedToMine"));
          }}
        />
      )}
      <div
        className={cx(
          styles.fileModalBody,
          bodyFill && styles.fileModalBodyFill,
        )}
      >
        {fileMissing ? (
          <div className={styles.fileMissingState} role="status">
            <FileX
              size={40}
              strokeWidth={1.5}
              className={styles.fileMissingIcon}
              aria-hidden
            />
            <p className={styles.fileMissingTitle}>
              {t(
                "chat.dockFileMaybeDeleted",
                "该文件可能为处理过程中的临时文件，当前已经被删除。",
              )}
            </p>
          </div>
        ) : (
          viewerPath && (
            <FileViewer
              agentId={agentId}
              path={viewerPath}
              fromWorkspace={false}
              editMode={editMode}
              value={content}
              onChange={setContent}
              fileLoading={fileLoading}
              previewMode={previewMode}
              refreshToken={refreshToken}
            />
          )
        )}
      </div>
    </div>
  );
}
