import type { ReactNode } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import styles from "./BoardStateCard.module.less";

export default function BoardStateCard({
  icon,
  title,
  description,
  retry,
}: {
  icon?: string;
  title: string;
  description?: ReactNode;
  retry?: { label: string; run: () => void };
}) {
  return (
    <section
      className={styles.card}
      role={retry ? "alert" : undefined}
      aria-label={title}
    >
      {retry ? (
        <span className={styles.warning} aria-hidden>
          <TriangleAlert size={30} />
        </span>
      ) : (
        <span className={styles.icon} aria-hidden>
          {icon}
        </span>
      )}
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {retry && (
        <button type="button" onClick={retry.run}>
          <RefreshCw size={14} aria-hidden />
          {retry.label}
        </button>
      )}
    </section>
  );
}
