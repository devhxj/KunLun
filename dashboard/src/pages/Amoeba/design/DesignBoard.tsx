import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Alert, Button, Modal, Space, Spin } from "antd";
import { LayoutTemplate, List, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import {
  amoebaDesignApi,
  type DesignConfig,
  type DesignManifest,
  type DesignVersion,
} from "../../../api/modules/amoebaDesign";
import { apiErrorMessage } from "../../../utils/apiError";
import { ApiResponseError } from "../../../api/responseError";
import BoardV3 from "../versions/BoardV3";
import boardStyles from "../index.module.less";
import { useBoardPanelResize } from "../useBoardPanelResize";
import RailEdgeControl from "../../../components/RailEdgeControl";
import styles from "./DesignBoard.module.less";

const DesignEditor = lazy(() => import("./DesignEditor"));
const TabManagement = lazy(() => import("./TabManagement"));
const changeKey = "amoeba:design-changed";
const accessLeaseMs = 60000;

export default function DesignBoard() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [manifest, setManifest] = useState<DesignManifest | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [management, setManagement] = useState(false);
  const [staticId, setStaticId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [rendered, setRendered] = useState<{
    versionId: string;
    revision: number;
  } | null>(null);
  const [renderFailure, setRenderFailure] = useState<{
    versionId: string;
    revision: number;
  } | null>(null);
  const leaseEnd = useRef(0);
  const leaseTimer = useRef<ReturnType<typeof setTimeout>>();
  const [preview, setPreview] = useState<{
    target: string;
    linkedId: string | null;
    config: DesignConfig;
    version?: DesignVersion;
  } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const target = params.get("design");
  const linkedId = params.get("draft");
  const choosingTab = !target && params.get("edit") === "tabs";
  const cancelRequest = useCallback(() => pending.current?.abort(), []);
  const refresh = useCallback(async () => {
    cancelRequest();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const next = await amoebaDesignApi.manifest(controller.signal);
      if (!controller.signal.aborted) {
        clearTimeout(leaseTimer.current);
        leaseEnd.current = Date.now() + accessLeaseMs;
        leaseTimer.current = setTimeout(() => {
          setManifest(null);
          setPreview(null);
          setRendered(null);
          setError(new Error(t("amoeba.designHost.accessExpired")));
        }, accessLeaseMs);
        setPreview((draft) => {
          if (!draft) return null;
          const allowed =
            draft.target === "frame"
              ? next.can_design_frame
              : next.tabs.some(
                  (tab) => tab.id === draft.target && tab.can_edit,
                );
          return allowed ? draft : null;
        });
        setManifest(next);
        setCheckingAccess(false);
        setError(null);
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (
          (reason instanceof ApiResponseError &&
            [401, 403].includes(reason.status)) ||
          (reason instanceof Error &&
            /^(?:Unauthorized|Request failed: (?:401|403)\b)/.test(
              reason.message,
            ))
        ) {
          setManifest(null);
          setPreview(null);
          setStaticId(null);
          setRendered(null);
          leaseEnd.current = 0;
        }
        setError(reason);
      }
    }
  }, [cancelRequest, t]);
  useEffect(() => {
    void refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === changeKey) void refresh();
    };
    function resume() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() >= leaseEnd.current) {
        setManifest(null);
        setPreview(null);
      }
      setCheckingAccess(true);
      void refresh();
    }
    const renew = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, accessLeaseMs / 2);
    // Moving focus from the content iframe to the host toolbar also fires focus.
    // Preserve the click while a current lease is valid. Visibility/pageshow
    // separately conceal a restored browser page until its access is checked.
    function focus() {
      if (Date.now() >= leaseEnd.current) resume();
      else void refresh();
    }
    window.addEventListener("focus", focus);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelRequest();
      clearTimeout(leaseTimer.current);
      clearInterval(renew);
      window.removeEventListener("focus", focus);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh, cancelRequest]);

  const saved = useCallback(() => {
    void refresh();
    try {
      localStorage.setItem(changeKey, String(Date.now()));
    } catch {
      // Private browsing can disable cross-window notifications.
    }
  }, [refresh]);

  const recheckAccess = useCallback(() => {
    setCheckingAccess(true);
    setRendered(null);
    void refresh();
  }, [refresh]);

  const setDesignTarget = (id: string | null, draftId?: string) => {
    setPreview(null);
    setCollapsed(false);
    if (id && id !== "frame") setStaticId(null);
    setManagement(false);
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("edit");
      if (id) next.set("design", id);
      else next.delete("design");
      if (draftId) next.set("draft", draftId);
      else next.delete("draft");
      if (id && id !== "frame") next.set("tab", id);
      return next;
    });
  };
  const selectTab = (id: string) => {
    if (target !== "frame" && target !== id) setPreview(null);
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("tab", id);
      if (target && target !== id && target !== "frame") {
        next.delete("design");
        next.delete("draft");
      }
      return next;
    });
  };
  const onPreview = useCallback(
    (config: DesignConfig | null, version?: DesignVersion) => {
      setPreview(
        config && target ? { target, linkedId, config, version } : null,
      );
    },
    [target, linkedId],
  );
  const acknowledge = useCallback((versionId: string, revision: number) => {
    setRenderFailure(null);
    setRendered((current) =>
      current?.versionId === versionId && current.revision === revision
        ? current
        : { versionId, revision },
    );
  }, []);
  const handlePreviewPending = useCallback(() => {
    setRendered(null);
    setRenderFailure(null);
  }, []);
  const handleRenderFailure = useCallback(
    (versionId: string, revision: number) => {
      setRendered(null);
      setRenderFailure({ versionId, revision });
    },
    [],
  );
  const selectStatic = useCallback(
    (id: string | null) => {
      setStaticId(id);
      if (id && target && target !== "frame") {
        setPreview(null);
        setParams((previous) => {
          const next = new URLSearchParams(previous);
          next.delete("design");
          next.delete("draft");
          return next;
        });
      }
    },
    [target, setParams],
  );

  useEffect(() => {
    const requested = params.get("tab");
    if (
      !manifest ||
      !requested ||
      manifest.tabs.some(
        (tab) =>
          tab.id === requested &&
          ((tab.enabled && tab.can_view) ||
            (tab.id === target && tab.can_edit)),
      )
    )
      return;
    const next = new URLSearchParams(params);
    const fallback = manifest.tabs.find((tab) => tab.enabled && tab.can_view);
    if (fallback) next.set("tab", fallback.id);
    else next.delete("tab");
    setParams(next, { replace: true });
  }, [manifest, params, setParams, target]);

  const editTab = manifest?.tabs.find(
    (tab) => tab.id === target && tab.can_edit,
  );
  const editingFrame =
    target === "frame" && manifest?.can_design_frame === true;
  const editing = editingFrame || Boolean(editTab);
  const resize = useBoardPanelResize(editing && !collapsed, 600);

  const loadError = error != null && (
    <Alert
      type="error"
      showIcon
      message={apiErrorMessage(error, t("amoeba.designHost.loadError"), t)}
      action={
        <Button onClick={() => void refresh()}>
          {t("amoeba.designHost.retry")}
        </Button>
      }
    />
  );
  if (!manifest) return loadError || <Spin className={styles.loading} />;

  const config =
    editing && preview?.target === target && preview.linkedId === linkedId
      ? preview.config
      : undefined;
  const tabs = manifest.tabs
    .filter((tab) => (tab.enabled && tab.can_view) || tab.id === editTab?.id)
    .map((tab) =>
      tab.id === editTab?.id
        ? {
            ...tab,
            enabled: true,
            versionId:
              preview?.target === tab.id && config && preview.version
                ? preview.version.id
                : tab.active_version_id,
            revision:
              preview?.target === tab.id && config
                ? preview.version?.revision ?? 0
                : tab.active_revision ?? 0,
            versionMode:
              preview?.target === tab.id && config && preview.version
                ? !preview.version.published
                  ? ("draft" as const)
                  : preview.version.id !== tab.active_version_id
                  ? ("history" as const)
                  : ("published" as const)
                : ("published" as const),
            config: config && "template" in config ? config : tab.config,
          }
        : {
            ...tab,
            versionId: tab.active_version_id,
            revision: tab.active_revision ?? 0,
          },
    );
  const wanted = editTab?.id ?? params.get("tab");
  const current = tabs.find((tab) => tab.id === wanted) ?? tabs[0];
  const editableTabs = manifest.tabs.filter((tab) => tab.can_edit);
  const defaultEditTab =
    editableTabs.find((tab) => tab.id === current?.id) ?? editableTabs[0];
  const frameAvailable = manifest.can_design_frame || manifest.can_manage_tabs;
  const showActions =
    !editing && !management && (frameAvailable || Boolean(defaultEditTab));
  const targetActions =
    editingFrame && manifest.can_manage_tabs ? (
      <Button
        icon={<List size={15} />}
        title={t("amoeba.designHost.manage")}
        aria-label={t("amoeba.designHost.manage")}
        aria-haspopup="dialog"
        onClick={() => setManagement(true)}
      >
        {t("amoeba.designEditor.short.manage")}
      </Button>
    ) : null;
  const actions = showActions && (
    <div
      className={styles.actions}
      role="group"
      aria-label={t("amoeba.designHost.designActions")}
    >
      {frameAvailable && (
        <Button
          shape="round"
          icon={<LayoutTemplate size={15} />}
          onClick={() =>
            manifest.can_design_frame
              ? setDesignTarget("frame")
              : setManagement(true)
          }
        >
          {t("amoeba.designHost.frame")}
        </Button>
      )}
      {defaultEditTab && (
        <Button
          shape="round"
          type="primary"
          icon={<Pencil size={15} />}
          onClick={() => setDesignTarget(defaultEditTab.id)}
        >
          {t("amoeba.designHost.editBoard")}
        </Button>
      )}
    </div>
  );
  return (
    <div className={styles.host}>
      {loadError}
      {target && !editing && (
        <Alert
          type="warning"
          showIcon
          message={t("amoeba.designHost.denied")}
          action={
            <Button size="small" onClick={() => setDesignTarget(null)}>
              {t("amoeba.designHost.back")}
            </Button>
          }
        />
      )}
      <div
        className={styles.workspace}
        ref={resize.workspace}
        style={checkingAccess ? { visibility: "hidden" } : undefined}
      >
        <div className={`${boardStyles.page} ${styles.canvas}`}>
          <BoardV3
            key={manifest.authorization_scope}
            design={{
              onPreviewRendered: acknowledge,
              onPreviewPending: handlePreviewPending,
              onPreviewError: handleRenderFailure,
              onAccessRevoked: recheckAccess,
              editingTab: Boolean(editTab),
              frame:
                editingFrame && config && "title" in config
                  ? config
                  : manifest.frame,
              tabs,
              tabId: current?.id ?? null,
              onTabChange: selectTab,
              staticId,
              onStaticChange: selectStatic,
            }}
          />
          {actions}
        </div>
        {editing && (
          <div className={styles.divider} data-collapsed={collapsed}>
            <RailEdgeControl
              side="start"
              alwaysShowToggle
              expanded={!collapsed}
              onToggle={() => setCollapsed(!collapsed)}
              label={t(
                collapsed
                  ? "amoeba.designHost.expandPanel"
                  : "amoeba.designHost.collapsePanel",
              )}
              hint={
                collapsed ? undefined : t("amoeba.designHost.resizeToggleHint")
              }
              onResizeStart={
                collapsed ? undefined : resize.separator.onPointerDown
              }
              onToggleResizeStart={
                collapsed ? undefined : resize.separator.onPointerDown
              }
              resizeLabel={t("amoeba.designHost.resizePanel")}
              resizeAttributes={{
                ...resize.separator,
                "aria-controls": "amoeba-design-workspace",
              }}
            />
          </div>
        )}
        {editing && target && (
          <aside
            id="amoeba-design-workspace"
            ref={resize.panel}
            style={resize.panelStyle}
            className={styles.editor}
            data-collapsed={collapsed}
            aria-label={t("amoeba.designHost.designer")}
          >
            <Suspense fallback={<Spin />}>
              <DesignEditor
                key={target}
                target={target}
                targetActions={targetActions}
                editableTabs={editableTabs}
                onDraftTargetChange={(draft) =>
                  setDesignTarget(draft.target, draft.id)
                }
                name={editTab?.name ?? t("amoeba.designHost.frame")}
                onPreview={onPreview}
                rendered={rendered}
                renderFailure={renderFailure}
                onPublished={saved}
                onClose={() => setDesignTarget(null)}
              />
            </Suspense>
          </aside>
        )}
      </div>
      {management && manifest.can_manage_tabs && (
        <Suspense fallback={null}>
          <TabManagement
            open
            onChange={saved}
            onClose={() => setManagement(false)}
            onDesign={setDesignTarget}
          />
        </Suspense>
      )}
      {choosingTab && (
        <Modal
          title={t("amoeba.designHost.chooseBoard")}
          open
          onCancel={() => setDesignTarget(null)}
          footer={null}
        >
          {editableTabs.length ? (
            <Space direction="vertical">
              {editableTabs.map((tab) => (
                <Button key={tab.id} onClick={() => setDesignTarget(tab.id)}>
                  {tab.name}
                </Button>
              ))}
            </Space>
          ) : (
            <Alert type="warning" message={t("amoeba.designHost.denied")} />
          )}
        </Modal>
      )}
    </div>
  );
}
