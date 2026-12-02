import { useId } from "react";
import { Form, Upload } from "antd";
import { FileCode, UploadCloud } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./SharedBoardEditor.module.less";

export default function SharedBoardFileInput({
  file,
  disabled,
  hint,
  onChange,
  onError,
}: {
  file: File | null;
  disabled: boolean;
  hint?: string;
  onChange: (file: File) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();

  return (
    <Form.Item label={t("amoeba.sharedBoards.file")} htmlFor={id} extra={hint}>
      <Upload.Dragger
        id={id}
        accept=".html,.htm"
        disabled={disabled}
        showUploadList={false}
        beforeUpload={(next) => {
          if (!/\.html?$/i.test(next.name)) {
            onError(t("amoeba.sharedBoards.invalidFileType"));
          } else if (next.size > 12 * 1024 * 1024) {
            onError(t("amoeba.sharedBoards.fileTooLarge"));
          } else {
            onChange(next);
            onError("");
          }
          return Upload.LIST_IGNORE;
        }}
      >
        <div className={styles.uploadContent}>
          <span className={styles.uploadIcon} aria-hidden="true">
            {file ? <FileCode size={22} /> : <UploadCloud size={22} />}
          </span>
          <span className={styles.uploadText}>
            <span className={styles.uploadTitle} title={file?.name}>
              {file?.name ?? t("amoeba.sharedBoards.chooseFile")}
            </span>
            <span className={styles.uploadHint}>
              {t(
                file
                  ? "amoeba.sharedBoards.changeFile"
                  : "amoeba.sharedBoards.fileFormat",
              )}
            </span>
          </span>
        </div>
      </Upload.Dragger>
    </Form.Item>
  );
}
