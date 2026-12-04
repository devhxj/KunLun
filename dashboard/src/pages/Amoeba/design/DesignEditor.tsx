import { useEffect, useState, type ReactNode } from "react";
import { Button, ColorPicker, Input, Modal, Select } from "antd";
import {
  Eye,
  EyeOff,
  FilePlus2,
  History,
  RotateCcw,
  Save,
  Send,
  Settings2,
  X,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  amoebaDesignApi,
  type DesignConfig,
  type DesignHistory,
  type DesignTab,
  type DesignVersion,
  type FrameConfig,
} from "../../../api/modules/amoebaDesign";
import { apiErrorMessage, parseApiError } from "../../../utils/apiError";
import { BoardIconButton } from "../versions/BoardIconButton";
import KunlunMascot from "../../../components/KunlunMascot";
import DesignExpertPanel from "./DesignExpertPanel";
import DesignHistoryDialog from "./DesignHistoryDialog";
import styles from "./DesignEditor.module.less";

interface Props {
  targetActions?: ReactNode;
  editableTabs?: Pick<DesignTab, "id" | "name" | "enabled">[];
  onDraftTargetChange?: (draft: DesignVersion) => void;
  target: string;
  name: string;
  onPreview: (config: DesignConfig | null) => void;
  onPublished: () => void;
  onClose: () => void;
}

function defaultConfig(frame: boolean): DesignConfig {
  return frame
    ? { title: "湖北销售三级看板", accent: "#c8102e", density: "comfortable" }
    : { template: "custom", heading: "", metrics: [], blocks: [] };
}

export default function DesignEditor(props: Props) {
  return <TargetEditor key={props.target} {...props} />;
}

function TargetEditor({
  targetActions,
  editableTabs,
  onDraftTargetChange,
  target,
  name,
  onPreview,
  onPublished,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const label = (key: string, options?: Record<string, unknown>) =>
    t("amoeba.designEditor." + key, options ?? {});
  const [params] = useSearchParams();
  const linkedId = params.get("design") === target ? params.get("draft") : null;
  const isFrame = target === "frame";
  const [history, setHistory] = useState<DesignHistory | null>(null);
  const [config, setConfig] = useState<DesignConfig>(() =>
    defaultConfig(isFrame),
  );
  const [base, setBase] = useState<string | null>(null);
  const [selected, setSelected] = useState<DesignVersion | null>(null);
  const [versionName, setVersionName] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState<{
    config: FrameConfig;
    name: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [rollbackConflict, setRollbackConflict] = useState(false);
  const [missing, setMissing] = useState(false);
  const [retry, setRetry] = useState(0);
  const [confirmation, setConfirmation] = useState<DesignVersion | null>(null);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState(target);
  const [creatingError, setCreatingError] = useState<unknown>(null);
  const [workingDraftId, setWorkingDraftId] = useState<string | null>(null);
  const activeDraft =
    !isFrame && selected && !selected.published ? selected : null;
  const activeDraftId = activeDraft?.id;
  const code = parseApiError(error)?.code;
  const status =
    error instanceof Error
      ? /^Request failed: (\d{3})\b/.exec(error.message)?.[1]
      : undefined;
  const revoked = code === "FORBIDDEN" || status === "403";
  const conflict = code === "AMOEBA_DESIGN_CONFLICT" || status === "409";

  useEffect(() => {
    let live = true;
    amoebaDesignApi.history(target).then(
      (result) => {
        if (!live) return;
        const published = result.versions.find(
          (version) => version.id === result.active_id,
        );
        const linked = result.versions.find(
          (version) => version.id === linkedId,
        );
        const loaded = (linked ?? published)?.config ?? defaultConfig(isFrame);
        setHistory(result);
        setConfig(loaded);
        setBase(
          linked && linked.id !== result.active_id
            ? linked.base_version_id
            : result.active_id,
        );
        setSelected(linked ?? null);
        setVersionName(linked?.name ?? "");
        setEditing(null);
        setHistoryOpen(false);
        setConfirmation(null);
        setDraftName(null);
        setCreatingError(null);
        setPreviewing(Boolean(linked && linked.id !== result.active_id));
        setMissing(Boolean(linkedId && !linked));
        setError(null);
      },
      (failure: unknown) => {
        if (live) setError(failure);
      },
    );
    return () => {
      live = false;
    };
  }, [target, isFrame, linkedId, retry]);

  useEffect(() => {
    onPreview(previewing && !revoked ? config : null);
  }, [config, previewing, revoked, onPreview]);

  useEffect(() => {
    if (!activeDraftId) return;
    let live = true;
    async function checkDraft() {
      if (!activeDraftId) return;
      try {
        const version = await amoebaDesignApi.version(target, activeDraftId);
        if (live && version.published) {
          setSelected(null);
          setConfirmation(null);
          setPreviewing(false);
          setWorkingDraftId(null);
          setVersionName("");
        }
      } catch (failure) {
        if (live && parseApiError(failure)?.code === "FORBIDDEN")
          setError(failure);
      }
    }
    const changed = (event: StorageEvent) => {
      if (event.key === "amoeba:design-changed") void checkDraft();
    };
    window.addEventListener("focus", checkDraft);
    window.addEventListener("storage", changed);
    return () => {
      live = false;
      window.removeEventListener("focus", checkDraft);
      window.removeEventListener("storage", changed);
    };
  }, [activeDraftId, target]);

  function load(version: DesignVersion, activeId = history?.active_id) {
    setConfig(version.config);
    setBase(version.id === activeId ? version.id : version.base_version_id);
    setVersionName(version.name);
    setSelected(version);
    setConfirmation(null);
    setMissing(false);
    setError(null);
    setHistoryOpen(false);
  }

  function change(next: FrameConfig) {
    setEditing((current) => current && { ...current, config: next });
  }

  function applyConfig() {
    if (!editing) return;
    if (editing.config !== config || editing.name !== versionName) {
      setConfig(editing.config);
      setVersionName(editing.name.trim() || name);
      setSelected(null);
    }
    setEditing(null);
  }

  function openDraft(draft: DesignVersion) {
    setHistory(
      (current) =>
        current && {
          ...current,
          versions: [
            draft,
            ...current.versions.filter((version) => version.id !== draft.id),
          ],
        },
    );
    if (draft.published && !isFrame) {
      setSelected(null);
      setConfirmation(null);
      setPreviewing(false);
      setVersionName("");
      setWorkingDraftId(null);
    } else {
      load(draft);
      setPreviewing(true);
    }
  }

  async function createDraft() {
    if (!history || busy || !draftName?.trim()) return;
    setBusy(true);
    setCreatingError(null);
    try {
      const destination =
        target === draftTarget
          ? history
          : await amoebaDesignApi.history(draftTarget);
      const source = destination.versions.find(
        (version) => version.id === destination.active_id,
      );
      const created = await amoebaDesignApi.save(
        draftTarget,
        draftName.trim(),
        source?.config ?? defaultConfig(false),
        destination.active_id,
      );
      if (created.target === target) openDraft(created);
      else onDraftTargetChange?.(created);
      setDraftName(null);
    } catch (failure) {
      setCreatingError(failure);
      if (
        target === draftTarget &&
        parseApiError(failure)?.code === "FORBIDDEN"
      ) {
        setDraftName(null);
        setError(failure);
      } else if (
        target === draftTarget &&
        parseApiError(failure)?.code === "AMOEBA_DESIGN_CONFLICT"
      ) {
        await refreshHistory(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!history || !versionName.trim()) return;
    setBusy(true);
    setError(null);
    setRollbackConflict(false);
    try {
      const saved = await amoebaDesignApi.save(
        target,
        versionName.trim(),
        config,
        base,
      );
      setHistory({ ...history, versions: [saved, ...history.versions] });
      load(saved);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!confirmation || !history) return;
    const rollback = confirmation.published;
    setBusy(true);
    setError(null);
    setRollbackConflict(rollback);
    try {
      const published = await amoebaDesignApi.publish(
        target,
        confirmation.id,
        rollback ? history.active_id : confirmation.base_version_id,
        rollback,
        ...(!isFrame && !rollback ? [confirmation.config] : []),
      );
      setHistory({
        active_id: published.id,
        versions: history.versions.map((version) =>
          version.id === published.id ? published : version,
        ),
      });
      load(published);
      setBase(published.id);
      setPreviewing(false);
      onPublished();
    } catch (failure) {
      setError(failure);
    } finally {
      setConfirmation(null);
      setBusy(false);
    }
  }

  async function refreshHistory(rebase: boolean) {
    setBusy(true);
    try {
      const latest = await amoebaDesignApi.history(target);
      setHistory(latest);
      if (rebase) {
        if (isFrame) {
          setBase(latest.active_id);
          setSelected(null);
          setHistoryOpen(false);
        } else {
          openDraft(
            await amoebaDesignApi.save(
              target,
              versionName,
              config,
              latest.active_id,
            ),
          );
        }
      }
      setError(null);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  const frame = editing?.config;
  const unsaved = !selected && Boolean(versionName.trim());
  const pendingVersion =
    selected && selected.id !== history?.active_id ? selected : null;
  const draftWorking = Boolean(
    activeDraft && workingDraftId === activeDraft.id,
  );

  return (
    <aside
      className={styles.editor}
      aria-label={label(isFrame ? "frame" : "tab")}
    >
      <header className={styles.header}>
        <div className={styles.title}>
          <BoardIconButton
            type="text"
            size="small"
            label={label("close")}
            icon={<X size={18} />}
            onClick={() => {
              onPreview(null);
              onClose();
            }}
          />
          {!isFrame && <div className={styles.caption}>{label("tab")}</div>}
          <strong>{name}</strong>
          {activeDraft && (
            <span className={styles.draftTitle} title={activeDraft.name}>
              {activeDraft.name}
            </span>
          )}
        </div>
        <div
          className={styles.toolbar}
          role="group"
          aria-label={label("toolbar")}
        >
          {targetActions}
          {history && !revoked && (
            <>
              {!isFrame && (
                <Button
                  type={activeDraft ? "default" : "primary"}
                  disabled={busy || draftWorking}
                  icon={<FilePlus2 size={15} />}
                  onClick={() => {
                    setCreatingError(null);
                    setDraftTarget(target);
                    setDraftName("");
                  }}
                >
                  {label("newDraft")}
                </Button>
              )}
              {isFrame && "title" in config && (
                <Button
                  icon={<Settings2 size={15} />}
                  disabled={busy}
                  onClick={() => setEditing({ config, name: versionName })}
                >
                  {label("viewConfig")}
                </Button>
              )}
              {isFrame && (unsaved || pendingVersion) && (
                <Button
                  icon={previewing ? <EyeOff size={15} /> : <Eye size={15} />}
                  aria-pressed={previewing}
                  onClick={() => setPreviewing(!previewing)}
                >
                  {label(previewing ? "stopPreview" : "preview")}
                </Button>
              )}
              <Button
                icon={<History size={15} />}
                disabled={busy || draftWorking}
                onClick={() => setHistoryOpen(true)}
              >
                {label("history")}
              </Button>
              {isFrame && unsaved && (
                <Button
                  type="primary"
                  icon={<Save size={15} />}
                  disabled={busy || conflict}
                  onClick={() => void save()}
                >
                  {label("save")}
                </Button>
              )}
              {pendingVersion && (
                <Button
                  type="primary"
                  icon={
                    pendingVersion.published ? (
                      <RotateCcw size={15} />
                    ) : (
                      <Send size={15} />
                    )
                  }
                  disabled={busy || conflict || draftWorking}
                  onClick={() => setConfirmation(pendingVersion)}
                >
                  {label(pendingVersion.published ? "rollback" : "publish")}
                </Button>
              )}
            </>
          )}
        </div>
      </header>
      <div className={styles.body} aria-busy={busy}>
        {missing && <p role="alert">{label("draftMissing")}</p>}
        {error != null && (
          <div className={styles.error} role="alert">
            <div>
              {conflict
                ? label("conflict")
                : apiErrorMessage(error, label("requestFailed"), t)}
            </div>
            {conflict && (
              <Button
                size="small"
                type="text"
                disabled={busy}
                onClick={() => void refreshHistory(!rollbackConflict)}
              >
                {label(rollbackConflict ? "refresh" : "rebase")}
              </Button>
            )}
            {!history && !revoked && (
              <Button
                size="small"
                type="text"
                onClick={() => setRetry((value) => value + 1)}
              >
                {label("refresh")}
              </Button>
            )}
          </div>
        )}
        {!history && error == null && <p role="status">{label("loading")}</p>}
        {history && !revoked && !isFrame && !activeDraft && (
          <div className={styles.locked} role="status">
            <KunlunMascot width={88} height={88} />
            <strong>{label("locked")}</strong>
            <span>{label("lockedHint")}</span>
          </div>
        )}
        {history && !revoked && (isFrame || activeDraft) && (
          <DesignExpertPanel
            key={activeDraft?.id ?? target}
            target={target}
            name={name}
            draftId={activeDraft?.id}
            reference={{ config, base_version_id: base }}
            onDraftBusyChange={(value) => {
              if (activeDraft)
                setWorkingDraftId((current) =>
                  value
                    ? activeDraft.id
                    : current === activeDraft.id
                    ? null
                    : current,
                );
            }}
            onDraftCreated={(draft) => {
              if (
                draft.target === target &&
                (isFrame || draft.id === activeDraft?.id)
              )
                openDraft(draft);
            }}
          />
        )}
      </div>
      <Modal
        title={label("newDraftTitle")}
        open={draftName !== null && !isFrame && !revoked}
        onCancel={() => {
          if (!busy) setDraftName(null);
        }}
        onOk={() => void createDraft()}
        okText={label("create")}
        cancelText={label("cancel")}
        okButtonProps={{ disabled: !draftName?.trim() }}
        confirmLoading={busy}
        closable={!busy}
        maskClosable={!busy}
        destroyOnHidden
      >
        {editableTabs && editableTabs.length > 1 && (
          <label className={styles.draftName}>
            {label("chooseDraftTab")}
            <Select
              aria-label={label("chooseDraftTab")}
              value={draftTarget}
              onChange={(id: string) => {
                setDraftTarget(id);
                setCreatingError(null);
              }}
              disabled={busy}
              options={editableTabs.map((tab) => ({
                value: tab.id,
                label: tab.enabled
                  ? tab.name
                  : `${tab.name} · ${t("amoeba.designHost.inactiveLabel")}`,
              }))}
            />
          </label>
        )}
        <label className={styles.draftName}>
          {label("draftName")}
          <Input
            autoFocus
            maxLength={80}
            disabled={busy}
            value={draftName ?? ""}
            onChange={(event) => setDraftName(event.target.value)}
            onPressEnter={() => void createDraft()}
          />
        </label>
        {creatingError != null && (
          <p role="alert">
            {apiErrorMessage(creatingError, label("requestFailed"), t)}
          </p>
        )}
      </Modal>
      <DesignHistoryDialog
        open={historyOpen && !revoked}
        target={target}
        name={name}
        tabs={!isFrame && onDraftTargetChange ? editableTabs : undefined}
        busy={busy}
        conflict={conflict}
        onClose={() => setHistoryOpen(false)}
        onSelect={(version, latest, rollback) => {
          setHistoryOpen(false);
          if (version.target !== target) {
            onDraftTargetChange?.(version);
            return;
          }
          setHistory(latest);
          if (rollback) setConfirmation(version);
          else {
            load(version, latest.active_id);
            setPreviewing(version.id !== latest.active_id);
          }
        }}
      />
      <Modal
        title={label("viewConfig")}
        open={Boolean(editing) && !revoked}
        onCancel={() => setEditing(null)}
        onOk={applyConfig}
        styles={{ body: { maxHeight: "60dvh", overflowY: "auto" } }}
        okText={label("apply")}
        cancelText={label("cancel")}
        destroyOnHidden
      >
        {editing && (
          <fieldset disabled={busy} className={styles.form}>
            <label>
              {label("versionName")}
              <Input
                aria-label={label("versionName")}
                value={editing.name}
                maxLength={100}
                placeholder={label("versionPlaceholder")}
                onChange={(event) => {
                  setEditing({ ...editing, name: event.target.value });
                }}
              />
            </label>
            {frame && (
              <>
                <label>
                  {label("title")}
                  <Input
                    aria-label={label("title")}
                    value={frame.title}
                    maxLength={80}
                    onChange={(event) =>
                      change({ ...frame, title: event.target.value })
                    }
                  />
                </label>
                <div className={styles.colorField}>
                  {label("accent")}
                  <ColorPicker
                    aria-label={label("accent")}
                    disabled={busy}
                    disabledAlpha
                    showText
                    value={frame.accent}
                    onChange={(color) =>
                      change({ ...frame, accent: color.toHexString() })
                    }
                  />
                </div>
                <label>
                  {label("density")}
                  <Select
                    aria-label={label("density")}
                    disabled={busy}
                    value={frame.density}
                    options={["comfortable", "compact"].map((value) => ({
                      value,
                      label: label(value),
                    }))}
                    onChange={(density: FrameConfig["density"]) =>
                      change({ ...frame, density })
                    }
                  />
                </label>
                <label>
                  {label("headerStyle")}
                  <Select
                    aria-label={label("headerStyle")}
                    disabled={busy}
                    value={frame.headerStyle ?? "plain"}
                    options={["plain", "tinted"].map((value) => ({
                      value,
                      label: label(value),
                    }))}
                    onChange={(
                      headerStyle: NonNullable<FrameConfig["headerStyle"]>,
                    ) => change({ ...frame, headerStyle })}
                  />
                </label>
              </>
            )}
          </fieldset>
        )}
      </Modal>
      <Modal
        title={label("confirmTitle")}
        open={Boolean(confirmation) && !revoked}
        onCancel={() => {
          if (!busy) setConfirmation(null);
        }}
        onOk={() => void publish()}
        okText={label("confirm")}
        cancelText={label("cancel")}
        confirmLoading={busy}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        keyboard={!busy}
        maskClosable={false}
        centered
        destroyOnHidden
      >
        {confirmation && (
          <p>
            {label(
              confirmation.published ? "confirmRollback" : "confirmPublish",
              { name, version: confirmation.name },
            )}
          </p>
        )}
      </Modal>
    </aside>
  );
}
