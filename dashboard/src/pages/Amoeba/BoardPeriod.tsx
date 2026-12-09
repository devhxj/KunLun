import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DatePicker, Segmented, Spin } from "antd";
import dayjs from "dayjs";
import { CalendarDays, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AmoebaDim } from "../../api/modules/amoeba";
import { useResolvedServerTimezone } from "../../hooks/useServerTimezone";
import styles from "./index.module.less";

const format = "YYYY-MM-DD";
const units = { d: "day", m: "month", y: "year" } as const;
const dimensions: AmoebaDim[] = ["d", "m", "y", "range"];

export function yesterdayInZone(timezone: string, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (name: string) => today.find((p) => p.type === name)!.value;
  return dayjs(`${part("year")}-${part("month")}-${part("day")}`)
    .subtract(1, "day")
    .format(format);
}

type Selection = {
  dim: AmoebaDim;
  anchor: string;
  from?: string;
  /** Original cutoff when a board opens on an earlier reported business day. */
  requestedDay?: string;
};
export function resolveBoardPeriod(selection: Selection, yesterday: string) {
  const { dim, anchor } = selection;
  if (dim === "range") {
    const start = selection.from ?? anchor;
    return { dim, start, asof: anchor, rangeStart: start };
  }
  if (dim === "d")
    return { dim, start: anchor, asof: anchor, rangeStart: undefined };
  const date = dayjs(anchor > yesterday ? yesterday : anchor);
  const end = date.endOf(units[dim]).format(format);
  return {
    dim,
    start: date.startOf(units[dim]).format(format),
    asof: end > yesterday ? yesterday : end,
    rangeStart: undefined,
  };
}

function usePeriodSelection(yesterday: string) {
  const [explicit, select] = useState<Selection>();
  const selection = explicit ?? { dim: "d", anchor: yesterday };
  const interval = resolveBoardPeriod(selection, yesterday);
  return {
    ...interval,
    yesterday,
    initialDay: explicit === undefined,
    requestedDay: explicit?.requestedDay,
    select,
    setDim: (dim: AmoebaDim) =>
      select({ dim, anchor: interval.asof, from: interval.start }),
  };
}

const PeriodContext = createContext<ReturnType<
  typeof usePeriodSelection
> | null>(null);

function PeriodProvider({
  yesterday,
  children,
}: {
  yesterday: string;
  children: ReactNode;
}) {
  const period = usePeriodSelection(yesterday);
  return (
    <PeriodContext.Provider value={period}>{children}</PeriodContext.Provider>
  );
}

export function BoardPeriodProvider({ children }: { children: ReactNode }) {
  const zone = useResolvedServerTimezone();
  if (!zone) return <Spin size="small" />;
  return (
    <PeriodProvider yesterday={yesterdayInZone(zone)}>
      {children}
    </PeriodProvider>
  );
}

export function useBoardPeriod() {
  const period = useContext(PeriodContext);
  if (!period) throw new Error("BoardPeriodProvider is required");
  return period;
}

export function formatBoardPeriod(
  start: string,
  end: string,
  language: string,
) {
  if (!language.startsWith("zh")) {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).formatRange(new Date(start), new Date(end));
  }

  const first = dayjs(start);
  const last = dayjs(end);
  const fullDate = "YYYY年M月D日";
  if (start === end) return first.format(fullDate);
  const endFormat = first.isSame(last, "month")
    ? "D日"
    : first.isSame(last, "year")
    ? "M月D日"
    : fullDate;
  return `${first.format(fullDate)} – ${last.format(endFormat)}`;
}

export function BoardPeriodPicker() {
  const { t, i18n } = useTranslation();
  const { dim, start, asof, yesterday, select, setDim } = useBoardPeriod();
  const [editing, setEditing] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const today = dayjs(yesterday).add(1, "day");
  const label = formatBoardPeriod(
    start,
    asof,
    i18n.resolvedLanguage ?? i18n.language,
  );
  const pickerProps = {
    open: true,
    autoFocus: true,
    size: "small" as const,
    allowClear: false,
    className: styles.periodEditor,
    popupAlign: { overflow: { adjustY: true, shiftX: true } },
    onOpenChange: setEditing,
    panelRender: (calendar: ReactNode) => (
      <div id={panelId} role="dialog" aria-label={t("amoeba.workspace.period")}>
        <div className={styles.periodModes}>
          <Segmented
            block
            aria-label={t("amoeba.workspace.period")}
            value={dim}
            onChange={setDim}
            options={dimensions.map((value) => ({
              value,
              label: t(`amoeba.dim.${value}`),
            }))}
          />
        </div>
        {calendar}
      </div>
    ),
  };

  function finishSelection() {
    setEditing(false);
    trigger.current?.focus();
  }

  return (
    <div
      className={styles.periodField}
      data-editing={editing}
      data-range={dim === "range"}
      onKeyDownCapture={(event) => {
        if (editing && event.key === "Escape") {
          event.stopPropagation();
          finishSelection();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={styles.periodTrigger}
        tabIndex={editing ? -1 : 0}
        aria-label={`${t("amoeba.workspace.period")} · ${label}`}
        aria-haspopup="dialog"
        aria-controls={editing ? panelId : undefined}
        aria-expanded={editing}
        onClick={() => setEditing(true)}
      >
        <CalendarDays size={15} strokeWidth={1.65} aria-hidden />
        <span>{label}</span>
        <ChevronDown size={13} aria-hidden />
      </button>
      {editing &&
        (dim === "range" ? (
          <DatePicker.RangePicker
            classNames={{ popup: { root: styles.periodRangePopup } }}
            {...pickerProps}
            maxDate={today}
            format={format}
            placeholder={[t("amoeba.periodStart"), t("amoeba.periodEnd")]}
            value={[dayjs(start), dayjs(asof)]}
            onChange={(dates) => {
              if (dates?.[0] && dates[1]) {
                select({
                  dim,
                  from: dates[0].format(format),
                  anchor: dates[1].format(format),
                });
                finishSelection();
              }
            }}
          />
        ) : (
          <DatePicker
            {...pickerProps}
            aria-label={t("amoeba.workspace.period")}
            maxDate={dim === "d" ? today : dayjs(yesterday)}
            picker={dim === "d" ? "date" : units[dim]}
            value={dayjs(asof)}
            onChange={(date) => {
              if (date) {
                select({ dim, anchor: date.format(format) });
                finishSelection();
              }
            }}
          />
        ))}
    </div>
  );
}
