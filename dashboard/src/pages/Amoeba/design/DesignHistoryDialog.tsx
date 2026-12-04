import { useEffect, useState } from "react";
import { Button, Modal, Select, Tag } from "antd";
import { Eye, History, Pencil, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  amoebaDesignApi,
  type DesignHistory,
  type DesignVersion,
} from "../../../api/modules/amoebaDesign";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { apiErrorMessage } from "../../../utils/apiError";
import { formatServerDateTime } from "../../../utils/formatMessageTime";
import styles from "./DesignEditor.module.less";

interface Props {
  open: boolean;
  target: string;
  name: string;
  tabs?: { id: string; name: string }[];
  busy: boolean;
  conflict: boolean;
  onClose: () => void;
  onSelect: (
    version: DesignVersion,
    history: DesignHistory,
    rollback: boolean,
  ) => void;
}

export default function DesignHistoryDialog({
  open,
  onClose,
  ...props
}: Props) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <Modal
      title={
        <span className={styles.historyTitle}>
          <History size={20} aria-hidden="true" />
          {t("amoeba.designEditor.history")}
        </span>
      }
      open={open}
      centered
      width={600}
      className={styles.historyDialog}
      onCancel={onClose}
      classNames={{ body: styles.historyBody }}
      footer={null}
    >
      <HistoryContent key={props.target} {...props} />
    </Modal>
  );
}

function HistoryContent({
  target,
  name,
  tabs,
  busy,
  conflict,
  onSelect,
}: Omit<Props, "open" | "onClose">) {
  const { t } = useTranslation();
  const label = (key: string) => t("amoeba.designEditor." + key);
  const [selected, setSelected] = useState(target);
  const timezone = useServerTimezone();
  const options = [
    { value: target, label: name },
    ...(tabs ?? [])
      .filter(({ id }) => id !== target)
      .map(({ id, name }) => ({ value: id, label: name })),
  ];
  const destination = options.some(({ value }) => value === selected)
    ? selected
    : target;

  return (
    <>
      {options.length > 1 && (
        <label className={styles.historyFilter}>
          {label("chooseDraftTab")}
          <Select
            size="large"
            aria-label={label("chooseDraftTab")}
            options={options}
            value={destination}
            onChange={setSelected}
            disabled={busy}
          />
        </label>
      )}
      <HistoryList
        key={destination}
        target={destination}
        busy={busy}
        conflict={conflict}
        allowRollback={destination === target}
        timezone={timezone}
        onSelect={onSelect}
      />
    </>
  );
}

function HistoryList({
  target,
  busy,
  conflict,
  allowRollback,
  timezone,
  onSelect,
}: Pick<Props, "target" | "busy" | "conflict" | "onSelect"> & {
  timezone: string;
  allowRollback: boolean;
}) {
  const { t } = useTranslation();
  const label = (key: string) => t("amoeba.designEditor." + key);
  const [history, setHistory] = useState<DesignHistory>();
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    amoebaDesignApi.history(target).then(
      (result) => {
        if (live) setHistory(result);
      },
      (reason: unknown) => {
        if (live) setError(reason);
      },
    );
    return () => {
      live = false;
    };
  }, [target]);

  if (error != null)
    return (
      <p role="alert">{apiErrorMessage(error, label("requestFailed"), t)}</p>
    );
  if (!history) return <p role="status">{label("loading")}</p>;
  const versions = history.versions.filter(
    (version) => version.target === target,
  );
  if (!versions.length) return <p>{label("emptyHistory")}</p>;
  return (
    <ul className={styles.history}>
      {versions.map((version) => {
        const active = version.id === history.active_id;
        return (
          <li key={version.id}>
            <div className={styles.versionInfo}>
              <div className={styles.versionHeading}>
                <strong>{version.name}</strong>
                <Tag bordered={false} color={active ? "processing" : undefined}>
                  {label(
                    active
                      ? "active"
                      : version.published
                      ? "published"
                      : "draft",
                  )}
                </Tag>
              </div>
              {version.created_at > 0 && (
                <span className={styles.caption}>
                  {formatServerDateTime(version.created_at, timezone)}
                </span>
              )}
            </div>
            <div className={styles.actions}>
              <Button
                icon={
                  version.published ? <Eye size={16} /> : <Pencil size={16} />
                }
                disabled={busy}
                onClick={() => onSelect(version, history, false)}
              >
                {label(version.published ? "viewVersion" : "continueDraft")}
              </Button>
              {allowRollback && version.published && !active && (
                <Button
                  type="text"
                  icon={<RotateCcw size={16} />}
                  disabled={busy || conflict}
                  onClick={() => onSelect(version, history, true)}
                >
                  {label("rollback")}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
