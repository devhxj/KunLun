import { lazy, Suspense, useState } from "react";
import {
  Alert,
  App,
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Popover,
  Spin,
  Tag,
} from "antd";
import { Archive, Pencil, Play, RefreshCw, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  amoebaVersionsApi,
  type BoardVersion,
  type BoardVersionMeta,
} from "../../../api/modules/amoebaVersions";
import { useTheme } from "../../../context/ThemeContext";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { apiErrorMessage } from "../../../utils/apiError";
import { formatServerDateTime } from "../../../utils/formatMessageTime";
import { BOARD_SDK_VERSION } from "./constants";
import { BoardIconButton } from "./BoardIconButton";
import styles from "./BoardHost.module.less";

const Monaco = lazy(() => import("../../../components/monaco"));

interface Props {
  reviewOpen: boolean;
  review: BoardVersion | null;
  reviewError: string | null;
  canRun: boolean;
  onCloseReview: () => void;
  onRun: () => void;
  publish: {
    id: string | null;
    version: BoardVersionMeta | null | undefined;
  } | null;
  onClosePublish: () => void;
  onPublish: (id: string | null) => Promise<void>;
  manageOpen: boolean;
  onCloseManage: () => void;
  versions: BoardVersionMeta[];
  activeId: string | null | undefined;
  viewingId: string | null | undefined;
  onSwitch: (id: string | null) => void;
  canPublish: boolean;
  onRequestPublish: (id: string | null) => void;
  refreshList: () => Promise<void>;
  updateVersion: (version: BoardVersionMeta) => void;
}

function VersionDetails({ version }: { version: BoardVersionMeta }) {
  const { t } = useTranslation();
  return (
    <Descriptions
      column={1}
      size="small"
      items={[
        {
          key: "name",
          label: t("amoeba.versions.name"),
          children: version.name,
        },
        {
          key: "note",
          label: t("amoeba.versions.note"),
          children: version.note || t("amoeba.versions.emptyValue"),
        },
        {
          key: "author",
          label: t("amoeba.versions.author"),
          children: version.created_by ?? t("amoeba.versions.emptyValue"),
        },
        {
          key: "sdk",
          label: t("amoeba.versions.sdk"),
          children: version.sdk_version,
        },
        {
          key: "digest",
          label: t("amoeba.versions.digest"),
          children: (
            <code className={styles.digest}>{version.source_sha256}</code>
          ),
        },
      ]}
    />
  );
}

export function BoardVersionDialogs({
  reviewOpen,
  review,
  reviewError,
  canRun,
  onCloseReview,
  onRun,
  publish,
  onClosePublish,
  onPublish,
  manageOpen,
  onCloseManage,
  versions,
  activeId,
  viewingId,
  onSwitch,
  canPublish,
  onRequestPublish,
  refreshList,
  updateVersion,
}: Props) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { message } = App.useApp();
  const timezone = useServerTimezone();
  const [renaming, setRenaming] = useState<BoardVersionMeta | null>(null);
  const [archiving, setArchiving] = useState<BoardVersionMeta | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<{ name: string; note: string }>();

  async function saveMeta(
    id: string,
    patch: Partial<Pick<BoardVersionMeta, "name" | "note" | "archived">>,
  ) {
    setSaving(true);
    try {
      updateVersion(await amoebaVersionsApi.update(id, patch));
      setRenaming(null);
      setArchiving(null);
      message.success(t("common.saveSuccess"));
      void refreshList();
    } catch (error) {
      message.error(
        apiErrorMessage(error, t("amoeba.versions.requestFailed"), t),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Drawer
        title={t("amoeba.versions.viewSource")}
        open={reviewOpen}
        onClose={onCloseReview}
        width="min(100vw, 740px)"
        destroyOnHidden
        styles={{ body: { display: "flex", flexDirection: "column", gap: 12 } }}
        extra={
          <BoardIconButton
            label={t("amoeba.versions.runPreview")}
            icon={<Play size={16} />}
            type="primary"
            disabled={!canRun}
            onClick={onRun}
          />
        }
      >
        {reviewError ? (
          <Alert type="error" showIcon message={reviewError} />
        ) : review ? (
          <>
            <VersionDetails version={review} />
            <Alert
              type="warning"
              showIcon
              message={
                review.sdk_version !== BOARD_SDK_VERSION
                  ? t("amoeba.versions.incompatible")
                  : t("amoeba.versions.previewWarning")
              }
            />
            <div className={styles.source}>
              <Suspense fallback={<Spin aria-label={t("common.loading")} />}>
                <Monaco
                  language="typescript"
                  theme={isDark ? "vs-dark" : "light"}
                  height="100%"
                  value={review.source}
                  loading={t("common.loading")}
                  options={{
                    ariaLabel: t("amoeba.versions.viewSource"),
                    readOnly: true,
                    domReadOnly: true,
                    automaticLayout: true,
                    minimap: { enabled: false },
                  }}
                />
              </Suspense>
            </div>
          </>
        ) : (
          <Spin aria-label={t("common.loading")} />
        )}
      </Drawer>
      <Modal
        title={t("amoeba.versions.setDefault")}
        open={publish !== null}
        okText={t("amoeba.versions.setDefault")}
        cancelText={t("common.cancel")}
        confirmLoading={saving}
        onCancel={onClosePublish}
        onOk={async () => {
          if (!publish) return;
          setSaving(true);
          try {
            await onPublish(publish.id);
          } finally {
            setSaving(false);
          }
        }}
      >
        {publish?.version ? (
          <>
            <VersionDetails version={publish.version} />
            <Alert
              type="warning"
              showIcon
              message={t("amoeba.versions.publishWarning")}
            />
          </>
        ) : (
          <p>{t("amoeba.versions.restoreBuiltin")}</p>
        )}
      </Modal>
      <Drawer
        title={t("amoeba.versions.manage")}
        open={manageOpen}
        onClose={onCloseManage}
        width="min(100vw, 740px)"
        classNames={{ body: styles.versionListBody }}
        extra={
          <BoardIconButton
            label={t("amoeba.versions.reloadVersions")}
            icon={<RefreshCw size={16} />}
            onClick={() => void refreshList()}
          />
        }
      >
        <ul className={styles.versions}>
          {[null, ...versions].map((version) => {
            const id = version?.id ?? null;
            const viewing = id === viewingId;
            const incompatible =
              !!version && version.sdk_version !== BOARD_SDK_VERSION;
            const created =
              version && formatServerDateTime(version.created_at, timezone);
            return (
              <li key={id ?? "builtin"} className={styles.version}>
                <div className={styles.versionInfo}>
                  {version ? (
                    <Popover
                      trigger={["click"]}
                      classNames={{ root: styles.versionPopover }}
                      title={version.name}
                      content={
                        <div className={styles.versionDetails}>
                          <span>{created}</span>
                          {version.note && <p>{version.note}</p>}
                        </div>
                      }
                    >
                      <button type="button" className={styles.versionName}>
                        {version.name}
                      </button>
                    </Popover>
                  ) : (
                    <strong className={styles.versionName}>
                      {t("amoeba.versions.builtin")}
                    </strong>
                  )}
                  {id === activeId && (
                    <Tag color="processing">{t("amoeba.versions.active")}</Tag>
                  )}
                  {version?.archived && (
                    <Tag>{t("amoeba.versions.archived")}</Tag>
                  )}
                  {incompatible && (
                    <Tag color="warning">
                      {t("amoeba.versions.incompatibleLabel")}
                    </Tag>
                  )}
                  {version?.note && (
                    <span className={styles.versionNote}>{version.note}</span>
                  )}
                </div>
                <span className={styles.versionMeta}>{created}</span>
                <div className={styles.versionActions}>
                  <Button
                    size="small"
                    type="primary"
                    disabled={viewing || version?.archived || incompatible}
                    onClick={() => onSwitch(id)}
                  >
                    {t(
                      viewing
                        ? "amoeba.versions.currentlyViewing"
                        : "amoeba.versions.switchVersion",
                    )}
                  </Button>
                  {viewing && canPublish && (
                    <Button
                      size="small"
                      onClick={() => onRequestPublish(id)}
                      aria-label={t("amoeba.versions.setDefault")}
                      title={t("amoeba.versions.setDefault")}
                    >
                      <Star
                        className={styles.compactIcon}
                        size={15}
                        aria-hidden
                      />
                      <span className={styles.actionLabel}>
                        {t("amoeba.versions.setDefault")}
                      </span>
                    </Button>
                  )}
                  {version && (
                    <>
                      <Button
                        size="small"
                        aria-label={t("amoeba.versions.editMetadata")}
                        title={t("amoeba.versions.editMetadata")}
                        onClick={() => {
                          setRenaming(version);
                          form.setFieldsValue({
                            name: version.name,
                            note: version.note,
                          });
                        }}
                      >
                        <Pencil
                          className={styles.compactIcon}
                          size={15}
                          aria-hidden
                        />
                        <span className={styles.actionLabel}>
                          {t("amoeba.versions.editMetadata")}
                        </span>
                      </Button>
                      <Button
                        size="small"
                        danger
                        aria-label={t("amoeba.versions.archive")}
                        title={t("amoeba.versions.archive")}
                        disabled={version.archived || version.id === activeId}
                        onClick={() => setArchiving(version)}
                      >
                        <Archive
                          className={styles.compactIcon}
                          size={15}
                          aria-hidden
                        />
                        <span className={styles.actionLabel}>
                          {t("amoeba.versions.archive")}
                        </span>
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Drawer>
      <Modal
        title={t("amoeba.versions.editMetadata")}
        open={renaming !== null}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        confirmLoading={saving}
        onCancel={() => setRenaming(null)}
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={({ name, note }) => {
            if (renaming) void saveMeta(renaming.id, { name, note });
          }}
        >
          <Form.Item
            name="name"
            label={t("amoeba.versions.name")}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t("amoeba.versions.nameRequired"),
              },
            ]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="note" label={t("amoeba.versions.note")}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={t("amoeba.versions.archive")}
        open={archiving !== null}
        okText={t("amoeba.versions.archive")}
        okButtonProps={{ danger: true, disabled: archiving?.id === activeId }}
        cancelText={t("common.cancel")}
        confirmLoading={saving}
        onCancel={() => setArchiving(null)}
        onOk={() =>
          archiving && void saveMeta(archiving.id, { archived: true })
        }
      >
        {t("amoeba.versions.confirmArchive", { name: archiving?.name })}
      </Modal>
    </>
  );
}
