import { useEffect, useId, useRef, useState } from "react";
import { Alert, Form, Input, Modal, Spin } from "antd";
import { useTranslation } from "react-i18next";
import {
  amoebaVersionsApi,
  type BoardVersion,
} from "@/api/modules/amoebaVersions";
import { userCan } from "../../../utils/permissions";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { apiErrorMessage } from "@/utils/apiError";
import { BOARD_SDK_VERSION } from "./constants";
import {
  readWorkspaceBoardSource,
  workspaceBoardSourcePath,
} from "./workspaceBoardSource";

type Props = {
  agentId: string;
  path: string;
  onClose: () => void;
  onCreated: (version: BoardVersion) => void;
};

export default function SubmitBoardVersion({
  agentId,
  path,
  onClose,
  onCreated,
}: Props) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const id = useId();
  const relativePath = userCan(user, "amoeba_edit")
    ? workspaceBoardSourcePath(agentId, path)
    : null;
  const [snapshot, setSnapshot] = useState<{
    agentId: string;
    path: string;
    source: string;
  } | null>(null);
  const [readError, setReadError] = useState<
    "tooLarge" | "invalidUtf8" | "empty" | "readFailed" | null
  >(null);
  const [createError, setCreateError] = useState("");
  const [name, setName] = useState(
    () => relativePath?.match(/(?:^|\/)(V\d+)-[a-f0-9]{24}\.tsx$/)?.[1] ?? "",
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);

  useEffect(() => {
    if (!relativePath) return;
    const controller = new AbortController();
    setSnapshot(null);
    setReadError(null);
    setCreateError("");
    void readWorkspaceBoardSource(
      agentId,
      relativePath,
      controller.signal,
    ).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (result.error) setReadError(result.error);
        else
          setSnapshot({ agentId, path: relativePath, source: result.source });
      },
      () => {
        if (!controller.signal.aborted) setReadError("readFailed");
      },
    );
    return () => controller.abort();
  }, [agentId, relativePath]);

  if (!relativePath) return null;
  const source =
    snapshot?.agentId === agentId && snapshot.path === relativePath
      ? snapshot.source
      : null;
  const canSubmit = source !== null && Boolean(name.trim());
  const submit = async () => {
    if (source === null || !canSubmit || creating.current) return;
    creating.current = true;
    setBusy(true);
    setCreateError("");
    try {
      const version = await amoebaVersionsApi.create({
        name: name.trim(),
        note: note.trim(),
        source,
        sdk_version: BOARD_SDK_VERSION,
      });
      onCreated(version);
    } catch (error) {
      setCreateError(
        apiErrorMessage(error, t("amoeba.versions.submit.createFailed"), t),
      );
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={t("amoeba.versions.submit.action")}
      okText={t("amoeba.versions.submit.button")}
      cancelText={t("common.cancel")}
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={busy}
      okButtonProps={{ disabled: !canSubmit }}
      cancelButtonProps={{ disabled: busy }}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
    >
      <p>{relativePath}</p>
      <Form layout="vertical" component="div">
        <Form.Item
          label={t("amoeba.versions.submit.name")}
          htmlFor={`${id}-name`}
          required
        >
          <Input
            id={`${id}-name`}
            maxLength={80}
            disabled={busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label={t("amoeba.versions.submit.note")}
          htmlFor={`${id}-note`}
        >
          <Input.TextArea
            id={`${id}-note`}
            rows={3}
            maxLength={500}
            disabled={busy}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Form.Item>
      </Form>
      {readError ? (
        <Alert
          type="error"
          message={t(`amoeba.versions.submit.${readError}`)}
          showIcon
        />
      ) : source === null ? (
        <Spin aria-label={t("common.loading")} size="small" />
      ) : null}
      {createError && <Alert type="error" message={createError} showIcon />}
    </Modal>
  );
}
