import type { MouseEvent, ReactNode } from "react";
import { Button } from "antd";
import { useTranslation } from "react-i18next";
import styles from "./SharedBoardEditor.module.less";

export default function AudiencePickerRow({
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
  loading?: boolean;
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
