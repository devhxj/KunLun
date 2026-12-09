import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Input, Popover } from "antd";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { SUBAGENT_EMOJI_OPTIONS } from "../utils/subagentEmojis";
import styles from "./EmojiPicker.module.less";

interface EmojiPickerProps {
  value?: string;
  onChange?: (emoji: string) => void;
  options?: readonly string[];
  label?: string;
  disabled?: boolean;
  /** Shown when value is empty (subagents default 🤖, skills ✨). */
  fallback?: string;
}

/** Popover grid of catalog emojis for subagent / skill icon selection. */
export default function EmojiPicker({
  value,
  onChange,
  options: preset,
  label,
  disabled,
  fallback = "🤖",
}: EmojiPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const choices = preset ?? SUBAGENT_EMOJI_OPTIONS;

  const options = useMemo(() => {
    const q = query.trim();
    if (!q) return choices;
    // Exact / substring match so pasted or partially typed emoji still filters.
    return choices.filter((emoji) => emoji.includes(q));
  }, [query, choices]);

  const current = (value || "").trim() || fallback;

  function dismiss(event: KeyboardEvent) {
    if (!open || event.key !== "Escape") return;
    event.stopPropagation();
    setOpen(false);
    setQuery("");
    trigger.current?.focus();
  }

  const panel = (
    <div className={styles.panel} onKeyDown={dismiss}>
      {!preset && (
        <Input
          allowClear
          size="small"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("common.emojiSearchPlaceholder")}
          aria-label={t("common.emojiSearchPlaceholder")}
          className={styles.search}
        />
      )}
      <div
        className={styles.grid}
        role="listbox"
        aria-label={label ?? t("common.emojiPickerLabel")}
      >
        {options.map((emoji) => {
          const active = emoji === current;
          return (
            <button
              key={emoji}
              type="button"
              role="option"
              aria-selected={active}
              aria-label={emoji}
              className={cx(styles.option, active && styles.active)}
              onClick={() => {
                onChange?.(emoji);
                setOpen(false);
                setQuery("");
                trigger.current?.focus();
              }}
            >
              <span aria-hidden>{emoji}</span>
            </button>
          );
        })}
        {options.length === 0 ? (
          <div className={styles.empty}>{t("common.emojiNoResults")}</div>
        ) : null}
      </div>
    </div>
  );

  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      content={panel}
      getPopupContainer={(node) =>
        node.closest('[role="dialog"]') ? node.parentElement! : document.body
      }
      styles={{ body: { padding: 0 } }}
      placement="bottomLeft"
      arrow={false}
    >
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        disabled={disabled}
        aria-label={label ?? t("common.emojiPickerLabel")}
        aria-haspopup="listbox"
        aria-expanded={open}
        onKeyDown={dismiss}
      >
        <span className={styles.triggerEmoji} aria-hidden>
          {current}
        </span>
        <span className={styles.triggerHint}>
          {label ?? t("common.emojiPick")}
        </span>
        {label && (
          <ChevronDown
            size={14}
            aria-hidden
            style={{ marginInlineStart: "auto" }}
          />
        )}
      </button>
    </Popover>
  );
}
