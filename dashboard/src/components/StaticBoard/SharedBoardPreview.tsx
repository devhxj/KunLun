import { useEffect, useState } from "react";
import { Alert, Button, Modal, Spin } from "antd";
import { useTranslation } from "react-i18next";
import { amoebaApi, type AmoebaSharedBoard } from "../../api/modules/amoeba";
import { message } from "../../utils/antdMessage";
import { saveBlobAsFile } from "../../utils/saveBlobAsFile";
import styles from "./index.module.less";

// Self-contained dashboards can render inline scripts and nested srcdoc views.
// Keep the iframe on an opaque origin and restrict resources to the document.
const previewHead = `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src about:; form-action 'none'; base-uri about:"><base href="about:srcdoc">`;

export default function SharedBoardPreview({
  board,
  onClose,
  read = amoebaApi.readSharedBoard,
}: {
  board: AmoebaSharedBoard;
  onClose?: () => void;
  read?: typeof amoebaApi.readSharedBoard;
}) {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void read(board.id, controller.signal)
      .then((blob) => blob.text())
      .then((text) => {
        if (!controller.signal.aborted) setHtml(text);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [board.id, read]);

  const download = async () => {
    setDownloading(true);
    try {
      await saveBlobAsFile(await read(board.id), board.filename);
    } catch {
      message.error(t("workspace.downloadFailed"));
    } finally {
      setDownloading(false);
    }
  };

  const preview = failed ? (
    <Alert type="error" message={t("amoeba.sharedBoards.loadFailed")} />
  ) : html === null ? (
    <Spin />
  ) : (
    <iframe
      className={styles.frame}
      referrerPolicy="no-referrer"
      sandbox="allow-scripts"
      srcDoc={previewHead + html}
      title={board.name}
    />
  );
  if (!onClose) return preview;

  return (
    <Modal
      open
      title={board.name}
      width={1120}
      onCancel={onClose}
      footer={
        <Button
          disabled={html === null}
          loading={downloading}
          onClick={() => void download()}
        >
          {t("common.download")}
        </Button>
      }
    >
      {preview}
    </Modal>
  );
}
