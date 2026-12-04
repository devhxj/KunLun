import { useRef, type HTMLAttributes, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./RailEdgeControl.module.less";

interface RailEdgeControlProps {
  /** Whether the panel this edge belongs to is currently expanded. */
  expanded: boolean;
  onToggle: () => void;
  /**
   * ``end`` — edge sits on the right of an expanded panel (collapse btn to the left).
   * ``start`` — edge sits where a collapsed panel was (expand btn to the right).
   */
  side?: "end" | "start";
  /** Optional aria / tooltip label override. */
  label?: string;
  /** Tooltip when it carries more than the name (e.g. its accelerator). */
  hint?: string;
  /** Keyboard accelerator, published to AT only. */
  shortcut?: string;
  className?: string;
  /**
   * When false, keep the hover hit-target / button but do not paint a divider
   * (used when this edge shares a line with a neighboring rail).
   */
  showLine?: boolean;
  /**
   * ``center`` straddles the divider (folder-tree toggle).
   * ``before`` / ``after`` sit on either side when two rails share one line.
   */
  placement?: "center" | "before" | "after";
  /**
   * Drag the upper stretch of the line to resize the panel. The centered
   * toggle stays a click target.
   */
  onResizeStart?: (event: PointerEvent<HTMLDivElement>) => void;
  /** Resize along the entire edge, including the toggle. Mark a drag to suppress its click. */
  onToggleResizeStart?: (
    event: PointerEvent<HTMLButtonElement>,
    markDragged: () => void,
  ) => void;
  resizeLabel?: string;
  resizeAttributes?: Pick<
    HTMLAttributes<HTMLDivElement>,
    | "onKeyDown"
    | "tabIndex"
    | "aria-controls"
    | "aria-valuemin"
    | "aria-valuemax"
    | "aria-valuenow"
  >;
  /** Keep the divider line without the hover toggle (nav fold lives elsewhere). */
  showToggle?: boolean;
  alwaysShowToggle?: boolean;
}

/**
 * Collapse/expand control anchored to a vertical rail line.
 * Matches the knowledge-base folder tree edge button.
 */
export default function RailEdgeControl({
  expanded,
  onToggle,
  side = "end",
  label,
  hint,
  shortcut,
  className,
  showLine = true,
  placement = "center",
  onResizeStart,
  onToggleResizeStart,
  resizeLabel,
  resizeAttributes,
  showToggle = true,
  alwaysShowToggle = false,
}: RailEdgeControlProps) {
  const { t } = useTranslation();
  const draggedToggle = useRef(false);
  const ariaLabel =
    label ??
    (expanded
      ? t("layout.collapsePanel", "收起面板")
      : t("layout.expandPanel", "展开面板"));

  return (
    <div
      className={[
        styles.edge,
        side === "start" ? styles.edgeStart : styles.edgeEnd,
        expanded ? null : styles.edgeCollapsed,
        showToggle ? null : styles.edgeLineOnly,
        alwaysShowToggle ? styles.edgePersistent : null,
        onToggleResizeStart ? styles.edgeFullResize : null,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {showLine ? <div className={styles.line} aria-hidden /> : null}
      {onResizeStart ? (
        <div
          className={styles.resizeGrip}
          onPointerDown={onResizeStart}
          role="separator"
          {...resizeAttributes}
          aria-orientation="vertical"
          aria-label={resizeLabel ?? t("chat.resizeSidebar", "调整侧栏宽度")}
        />
      ) : null}
      {showToggle ? (
        <button
          type="button"
          className={`${styles.btn} ${
            placement === "before"
              ? styles.btnBefore
              : placement === "after"
              ? styles.btnAfter
              : ""
          }`}
          onPointerDown={
            onToggleResizeStart &&
            ((event) => {
              if (event.button !== 0) return;
              draggedToggle.current = false;
              onToggleResizeStart(event, () => {
                draggedToggle.current = true;
              });
            })
          }
          onClick={(event) => {
            if (event.detail === 0 || !draggedToggle.current) onToggle();
            draggedToggle.current = false;
          }}
          aria-label={ariaLabel}
          aria-expanded={expanded}
          aria-keyshortcuts={shortcut}
          title={hint ?? ariaLabel}
        >
          {expanded === (side === "end") ? (
            <ChevronLeft size={14} strokeWidth={1.6} aria-hidden />
          ) : (
            <ChevronRight size={14} strokeWidth={1.6} aria-hidden />
          )}
        </button>
      ) : null}
    </div>
  );
}
