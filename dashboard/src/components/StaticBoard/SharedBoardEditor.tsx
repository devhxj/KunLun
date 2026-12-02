import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Alert, Button, Form, Input, Modal, Radio } from "antd";
import { Network, Shield, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  amoebaApi,
  MAX_SHARED_BOARD_NAME_LENGTH,
  type AmoebaBoardAudience,
  type AmoebaBoardAudienceOptions,
  type AmoebaSharedBoard,
} from "../../api/modules/amoeba";
import SharedBoardAudiencePicker from "./SharedBoardAudiencePicker";
import SharedBoardFileInput from "./SharedBoardFileInput";
import styles from "./SharedBoardEditor.module.less";

const privateAudience: AmoebaBoardAudience = {
  visibility: "owner",
  group_ids: [],
  role_ids: [],
  department_ids: [],
};

type Props = {
  board?: AmoebaSharedBoard;
  source?: { filename: string; read: () => Promise<Blob> };
  onClose: () => void;
  onSaved: (board: AmoebaSharedBoard) => void;
};

type PickerKind = "groups" | "roles" | "departments";

function AudiencePickerRow({
  label,
  chooseLabel,
  icon,
  names,
  count,
  open,
  loading,
  disabled,
  onOpen,
}: {
  label: string;
  chooseLabel: string;
  icon: ReactNode;
  names: string[];
  count: number;
  open: boolean;
  loading: boolean;
  disabled: boolean;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const summary = names.join(t("amoeba.sharedBoards.selectionSeparator"));
  return (
    <div className={styles.audienceRow}>
      <span className={styles.audienceIcon} aria-hidden>
        {icon}
      </span>
      <div className={styles.audienceText}>
        <div className={styles.audienceLabel}>
          {label}
          {count > 0 && (
            <span className={styles.selectionCount}>
              {t("amoeba.sharedBoards.selectedCount", { count })}
            </span>
          )}
        </div>
        {summary ? (
          <div className={styles.audienceSummary} title={summary}>
            {summary}
          </div>
        ) : (
          count === 0 && (
            <div className={styles.audienceSummary}>
              {t("amoeba.sharedBoards.noSelection")}
            </div>
          )
        )}
      </div>
      <Button
        aria-label={chooseLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        loading={loading}
        disabled={disabled}
        onClick={onOpen}
      >
        {t("amoeba.sharedBoards.choose")}
      </Button>
    </div>
  );
}

export default function SharedBoardEditor({
  board,
  source,
  onClose,
  onSaved,
}: Props) {
  const { t } = useTranslation();
  const [audience, setAudience] = useState<AmoebaBoardAudience>(
    board
      ? {
          visibility: board.visibility,
          group_ids: board.group_ids,
          role_ids: board.role_ids ?? [],
          department_ids: board.department_ids ?? [],
        }
      : privateAudience,
  );
  const { visibility, group_ids, role_ids, department_ids } = audience;
  const [groups, setGroups] = useState<Array<{
    id: string;
    name: string;
  }> | null>(null);
  const [groupsFailed, setGroupsFailed] = useState(false);
  const [picker, setPicker] = useState<{
    kind: PickerKind;
    open: boolean;
  } | null>(null);
  const pickerTrigger = useRef<HTMLElement | null>(null);
  const [targetOptions, setTargetOptions] =
    useState<AmoebaBoardAudienceOptions | null>(null);
  const [targetsFailed, setTargetsFailed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [customName, setCustomName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void amoebaApi.boardGroups().then(
      (options) => {
        if (active) setGroups(options);
      },
      () => {
        if (active) setGroupsFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (visibility !== "targeted" || targetOptions) return;
    const controller = new AbortController();
    setTargetsFailed(false);
    void amoebaApi
      .boardAudienceOptions(controller.signal)
      .then(setTargetOptions, () => {
        if (!controller.signal.aborted) setTargetsFailed(true);
      });
    return () => controller.abort();
  }, [visibility, targetOptions]);

  const filename = source?.filename ?? file?.name;
  const name = customName ?? filename ?? "";
  const canSave =
    Boolean(board || (filename && name.trim())) &&
    (visibility !== "groups" ||
      Boolean(
        groups &&
          group_ids.length &&
          group_ids.every((id) => groups.some((g) => g.id === id)),
      )) &&
    (visibility !== "targeted" ||
      Boolean(
        targetOptions &&
          (role_ids.length || department_ids.length) &&
          role_ids.every((id) =>
            targetOptions.roles.some((role) => role.id === id),
          ) &&
          department_ids.every((id) =>
            targetOptions.departments.some((dept) => dept.department_id === id),
          ),
      ));
  const targetLoadError = targetsFailed && visibility === "targeted";
  const groupsLoadError = groupsFailed && visibility === "groups";
  const pickerTitles = {
    groups: t("amoeba.sharedBoards.chooseGroups"),
    roles: t("amoeba.sharedBoards.chooseRoles"),
    departments: t("amoeba.sharedBoards.chooseDepartments"),
  };

  const openPicker = (kind: PickerKind, trigger: HTMLElement) => {
    if (picker) return;
    pickerTrigger.current = trigger;
    setPicker({ kind, open: true });
  };
  const closePicker = () =>
    setPicker((current) => (current ? { ...current, open: false } : null));
  const afterPickerClose = () => {
    setPicker(null);
    pickerTrigger.current?.focus();
  };
  const confirmPicker = (selection: Partial<AmoebaBoardAudience>) => {
    setAudience((current) => ({ ...current, ...selection }));
    closePicker();
  };

  const save = async () => {
    if (!canSave || busy) return;
    setBusy(true);
    setError("");
    try {
      if (board) {
        onSaved(await amoebaApi.updateBoardAudience(board.id, audience));
      } else if (filename) {
        const html = source ? await source.read() : file;
        if (html) {
          onSaved(
            await amoebaApi.shareBoard(html, filename, audience, name.trim()),
          );
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("amoeba.sharedBoards.submitFailed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={t(
        board
          ? "amoeba.sharedBoards.audience"
          : source
          ? "amoeba.sharedBoards.submit"
          : "amoeba.sharedBoards.create",
      )}
      onCancel={onClose}
      onOk={() => void save()}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
      maskClosable={!busy && !picker?.open}
      keyboard={!busy && !picker?.open}
      confirmLoading={busy}
      okButtonProps={{ disabled: !canSave }}
      okText={t(
        visibility === "owner" || board
          ? "common.save"
          : "amoeba.sharedBoards.submitButton",
      )}
      cancelText={t("common.cancel")}
    >
      <Form layout="vertical" component="div">
        {board || source ? (
          <p>{board?.name ?? source?.filename}</p>
        ) : (
          <SharedBoardFileInput
            file={file}
            disabled={busy}
            onChange={setFile}
            onError={setError}
          />
        )}
        {!board && (
          <Form.Item
            label={t("amoeba.sharedBoards.name")}
            htmlFor="amoeba-board-name"
            required
          >
            <Input
              id="amoeba-board-name"
              value={name}
              maxLength={MAX_SHARED_BOARD_NAME_LENGTH}
              disabled={busy}
              onChange={(event) => setCustomName(event.target.value)}
            />
          </Form.Item>
        )}
        <Form.Item label={t("amoeba.sharedBoards.audience")}>
          <Radio.Group
            className={styles.audienceChoices}
            aria-label={t("amoeba.sharedBoards.audience")}
            disabled={busy}
            value={visibility}
            onChange={(event) =>
              setAudience({
                ...privateAudience,
                visibility: event.target.value,
              })
            }
            options={[
              { value: "owner", label: t("resourceVisibility.owner") },
              { value: "groups", label: t("resourceVisibility.groups") },
              { value: "targeted", label: t("amoeba.sharedBoards.targeted") },
              { value: "all", label: t("amoeba.sharedBoards.allViewers") },
            ]}
          />
        </Form.Item>
        {visibility === "groups" && (
          <Form.Item>
            <div className={styles.audienceRows}>
              <AudiencePickerRow
                label={t("amoeba.sharedBoards.groups")}
                chooseLabel={pickerTitles.groups}
                icon={<UsersRound size={17} />}
                names={(groups ?? [])
                  .filter((group) => group_ids.includes(group.id))
                  .map((group) => group.name)}
                count={group_ids.length}
                open={picker?.kind === "groups" && picker.open}
                loading={!groups && !groupsFailed}
                disabled={busy || !groups}
                onOpen={(event) => openPicker("groups", event.currentTarget)}
              />
            </div>
          </Form.Item>
        )}
        {visibility === "targeted" && (
          <Form.Item extra={t("amoeba.sharedBoards.targetedHint")}>
            <div className={styles.audienceRows}>
              <AudiencePickerRow
                label={t("amoeba.sharedBoards.roles")}
                chooseLabel={pickerTitles.roles}
                icon={<Shield size={17} />}
                names={(targetOptions?.roles ?? [])
                  .filter((role) => role_ids.includes(role.id))
                  .map((role) => role.name)}
                count={role_ids.length}
                open={picker?.kind === "roles" && picker.open}
                loading={!targetOptions && !targetsFailed}
                disabled={busy || !targetOptions}
                onOpen={(event) => openPicker("roles", event.currentTarget)}
              />
              <AudiencePickerRow
                label={t("amoeba.sharedBoards.departments")}
                chooseLabel={pickerTitles.departments}
                icon={<Network size={17} />}
                names={(targetOptions?.departments ?? [])
                  .filter((department) =>
                    department_ids.includes(department.department_id),
                  )
                  .map((department) => department.name)}
                count={department_ids.length}
                open={picker?.kind === "departments" && picker.open}
                loading={!targetOptions && !targetsFailed}
                disabled={busy || !targetOptions}
                onOpen={(event) =>
                  openPicker("departments", event.currentTarget)
                }
              />
            </div>
          </Form.Item>
        )}
        {(error || groupsLoadError || targetLoadError) && (
          <Alert
            type="error"
            message={
              error ||
              t(
                groupsLoadError
                  ? "amoeba.sharedBoards.groupsFailed"
                  : "amoeba.sharedBoards.targetsFailed",
              )
            }
          />
        )}
      </Form>
      {picker && (
        <SharedBoardAudiencePicker
          open={picker.open}
          title={pickerTitles[picker.kind]}
          onClose={closePicker}
          afterClose={afterPickerClose}
          {...(picker.kind === "departments"
            ? {
                kind: "departments",
                options: targetOptions?.departments ?? [],
                value: department_ids,
                onConfirm: (department_ids) =>
                  confirmPicker({ department_ids }),
              }
            : {
                kind: "list",
                options:
                  (picker.kind === "groups" ? groups : targetOptions?.roles) ??
                  [],
                value: picker.kind === "groups" ? group_ids : role_ids,
                onConfirm: (ids) =>
                  confirmPicker(
                    picker.kind === "groups"
                      ? { group_ids: ids }
                      : { role_ids: ids },
                  ),
              })}
        />
      )}
    </Modal>
  );
}
