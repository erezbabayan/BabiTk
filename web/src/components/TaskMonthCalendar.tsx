import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";

import { ItemSourceChip } from "./ItemSourceChip";
import { isoDateToDdMmYyyy } from "../lib/date-display";
import { hebrewDayMark, hebrewDayTooltip, hebrewMonthHeading } from "../lib/hebrew-calendar";
import {
  HEBREW_CALENDAR_EVENT,
  readHebrewCalendarEnabled,
  writeHebrewCalendarEnabled,
} from "../lib/hebrew-calendar-pref";
import { formatItemTime } from "../lib/item-display";
import { boardSwipeActions } from "../lib/item-swipe-actions";
import { formatReminderRecurrenceLabel } from "../lib/resolve-item-reminder";
import {
  HEBREW_WEEKDAYS,
  calendarDayDotClass,
  calendarDayTaskRowClass,
  calendarDayTaskRowStyle,
  calendarItemRecurrence,
  calendarMonthExpandRange,
  calendarMonthFromYmd,
  calendarSwipeMonthDelta,
  calendarSearchHitsFromItems,
  groupCalendarSearchHitsByDay,
  calendarItemDueIso,
  groupCalendarTasksByDay,
  hebrewMonthTitle,
  isCalendarRecurringItem,
  monthGrid,
  shiftMonth,
  taskCalendarDayKey,
} from "../lib/task-calendar";
import type { MindtaskerItem } from "../types";
import { SwipeableItemCard } from "./SwipeableItemCard";
import { useCalendarDateDrag } from "../hooks/useCalendarDateDrag";
import {
  calendarDropPreviewText,
  calendarNavDelta,
  jerusalemClock,
} from "../lib/calendar-date-drag";

interface TaskMonthCalendarProps {
  items: MindtaskerItem[];
  focusYmd?: string | null;
  searchQuery?: string;
  /** Tag (or other) filter: list every match under the calendar, like search. */
  listAllMatches?: boolean;
  onSelectItem?: (item: MindtaskerItem) => void;
  onArchive?: (item: MindtaskerItem) => void;
  onDelete?: (item: MindtaskerItem) => void;
  compact?: boolean;
  swipeDisabled?: boolean;
  /**
   * Long-press drag of a task row onto a day cell (desktop + touch web).
   * Called only for a drop on a different day; the parent saves + offers undo.
   */
  onRescheduleItem?: (
    item: MindtaskerItem,
    occurrenceYmd: string,
    targetYmd: string,
  ) => void;
  /** Enables the long-press drag (off in selection mode). */
  dragEnabled?: boolean;
}

function useHebrewCalendarEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(readHebrewCalendarEnabled);
  useEffect(() => {
    const sync = () => setEnabled(readHebrewCalendarEnabled());
    window.addEventListener(HEBREW_CALENDAR_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(HEBREW_CALENDAR_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const update = useCallback((next: boolean) => {
    writeHebrewCalendarEnabled(next);
    setEnabled(next);
  }, []);
  return [enabled, update];
}

function HebrewDayDetail({
  ymd,
  mark,
}: {
  ymd: string;
  mark: ReturnType<typeof hebrewDayMark>;
}) {
  if (!mark) return null;
  return (
    <p className="px-1 text-[11px] text-slate-500" data-babitk-hebrew-detail={ymd}>
      <span>{isoDateToDdMmYyyy(ymd)}</span>
      <span className="mr-1 text-slate-400">{hebrewDayTooltip(mark)}</span>
    </p>
  );
}

function initialMonth(now = new Date()): { year: number; month: number } {
  const ymd = taskCalendarDayKey(now) ?? now.toISOString().slice(0, 10);
  return {
    year: Number(ymd.slice(0, 4)),
    month: Number(ymd.slice(5, 7)),
  };
}

function CalendarDayTaskRow({
  item,
  dueIso,
  extraDayCount = 0,
  rowId,
  onSelectItem,
  onArchive,
  onDelete,
  swipeDisabled,
  dragSource = false,
  swipePaused = false,
  onDragPointerDown,
}: {
  item: MindtaskerItem;
  dueIso: string;
  extraDayCount?: number;
  rowId?: string;
  onSelectItem?: (item: MindtaskerItem) => void;
  onArchive?: (item: MindtaskerItem) => void;
  onDelete?: (item: MindtaskerItem) => void;
  swipeDisabled?: boolean;
  dragSource?: boolean;
  /** Drag in progress: keep the same row element but ignore swipes. */
  swipePaused?: boolean;
  onDragPointerDown?: (event: PointerEvent<HTMLElement>) => void;
}) {
  const swipe =
    onArchive && onDelete && !swipeDisabled
      ? boardSwipeActions(
          () => onArchive(item),
          () => onDelete(item),
          "tasks",
        )
      : null;
  const recurring = isCalendarRecurringItem(item);
  const rowClass = calendarDayTaskRowClass(recurring);
  const rowStyle = calendarDayTaskRowStyle(recurring);
  const recurrenceLabel = formatReminderRecurrenceLabel(
    calendarItemRecurrence(item.metadata),
  );
  const timeLabel = formatItemTime(dueIso) ?? "";
  const extraLabel = extraDayCount > 0 ? "בכמה תאריכים" : "";
  const meta = [recurrenceLabel, extraLabel, timeLabel].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className="min-w-0 flex-1 truncate text-right font-medium text-slate-800">
        {item.title.trim() || "משימה"}
      </span>
      <ItemSourceChip item={item} />
      <span
        className={`shrink-0 text-[11px] ${recurring ? "font-medium text-teal-800" : "text-slate-500"}`}
      >
        {meta}
      </span>
    </>
  );
  if (!swipe) {
    return (
      <button
        type="button"
        id={rowId}
        data-babitk-calendar-task={item.id}
        data-babitk-calendar-recurring={recurring ? "true" : undefined}
        data-babitk-calendar-drag-source={dragSource ? "true" : undefined}
        onPointerDown={onDragPointerDown}
        onClick={() => onSelectItem?.(item)}
        className={rowClass}
        style={rowStyle}
      >
        {body}
      </button>
    );
  }
  return (
    <SwipeableItemCard
      compact
      disabled={swipePaused}
      leftAction={swipe.left}
      rightAction={swipe.right}
    >
      <div
        id={rowId}
        data-babitk-calendar-task={item.id}
        data-babitk-calendar-recurring={recurring ? "true" : undefined}
        data-babitk-calendar-drag-source={dragSource ? "true" : undefined}
        onPointerDown={onDragPointerDown}
        onClick={() => onSelectItem?.(item)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onSelectItem?.(item);
        }}
        tabIndex={0}
        className={`${rowClass} cursor-pointer`}
        style={rowStyle}
      >
        {body}
      </div>
    </SwipeableItemCard>
  );
}

export function TaskMonthCalendar({
  items,
  focusYmd = null,
  searchQuery = "",
  listAllMatches = false,
  onSelectItem,
  onArchive,
  onDelete,
  compact = false,
  swipeDisabled = false,
  onRescheduleItem,
  dragEnabled = false,
}: TaskMonthCalendarProps) {
  const todayYmd = taskCalendarDayKey(new Date()) ?? "";
  const [hebrewOn, setHebrewOn] = useHebrewCalendarEnabled();
  const searching = listAllMatches || searchQuery.trim().length > 0;
  const [{ year, month }, setCursor] = useState(initialMonth);
  const [selectedYmd, setSelectedYmd] = useState(todayYmd);
  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const drag = useCalendarDateDrag({
    enabled: dragEnabled && Boolean(onRescheduleItem),
    onNavHover: (nav) => goMonthRef.current(calendarNavDelta(nav)),
    onDrop: (itemId, occurrenceYmd, targetYmd) => {
      if (!targetYmd || targetYmd === occurrenceYmd) return;
      const item = itemsById.get(itemId);
      if (!item || !onRescheduleItem) return;
      onRescheduleItem(item, occurrenceYmd, targetYmd);
      // Show the target day so the moved task is visible right away.
      const next = calendarMonthFromYmd(targetYmd);
      if (next) setCursor(next);
      setSelectedYmd(targetYmd);
    },
  });
  const goMonthRef = useRef<(delta: number) => void>(() => {});

  useEffect(() => {
    if (!focusYmd) return;
    const next = calendarMonthFromYmd(focusYmd);
    if (!next) return;
    setCursor(next);
    setSelectedYmd(focusYmd);
  }, [focusYmd]);
  const cells = useMemo(() => monthGrid(year, month), [year, month]);
  const hebrewHeading = useMemo(
    () => (hebrewOn ? hebrewMonthHeading(year, month) : ""),
    [hebrewOn, year, month],
  );
  const hebrewByDay = useMemo(() => {
    if (!hebrewOn) return null;
    const marks = new Map<string, NonNullable<ReturnType<typeof hebrewDayMark>>>();
    for (const cell of cells) {
      const mark = hebrewDayMark(cell.ymd);
      if (mark) marks.set(cell.ymd, mark);
    }
    return marks;
  }, [cells, hebrewOn]);
  const expandRange = useMemo(
    () => calendarMonthExpandRange(year, month),
    [year, month],
  );
  const byDay = useMemo(
    () => groupCalendarTasksByDay(items, expandRange),
    [items, expandRange],
  );
  const selectedTasks = byDay.get(selectedYmd) ?? [];
  const searchHits = useMemo(
    () =>
      searching
        ? calendarSearchHitsFromItems(items, todayYmd || selectedYmd)
        : [],
    [items, searching, selectedYmd, todayYmd],
  );
  const searchGroups = useMemo(
    () => groupCalendarSearchHitsByDay(searchHits),
    [searchHits],
  );
  const monthPrefix = `${year}-${String(month).padStart(2, "0")}`;
  const monthTaskCount = useMemo(() => {
    const ids = new Set<string>();
    for (const [ymd, list] of byDay) {
      if (!ymd.startsWith(monthPrefix)) continue;
      for (const entry of list) ids.add(entry.item.id);
    }
    return ids.size;
  }, [byDay, monthPrefix]);

  const goMonth = useCallback(
    (delta: number) => {
      const next = shiftMonth(year, month, delta);
      const prefix = `${next.year}-${String(next.month).padStart(2, "0")}`;
      const busyDays = [...byDay.keys()].filter((ymd) => ymd.startsWith(prefix)).sort();
      setCursor(next);
      setSelectedYmd((ymd) => (ymd.startsWith(prefix) ? ymd : busyDays[0] ?? `${prefix}-01`));
    },
    [byDay, month, year],
  );
  goMonthRef.current = goMonth;

  const swipe = useRef({
    active: false,
    locked: null as boolean | null,
    x: 0,
    y: 0,
  });
  const suppressClick = useRef(false);

  function onSwipePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.dragging) return;
    swipe.current = { active: true, locked: null, x: event.clientX, y: event.clientY };
  }

  function onSwipePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!swipe.current.active || drag.dragging) return;
    const dx = event.clientX - swipe.current.x;
    const dy = event.clientY - swipe.current.y;
    if (swipe.current.locked === null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      const horizontal = Math.abs(dx) > Math.abs(dy);
      swipe.current.locked = horizontal;
      if (!horizontal) {
        swipe.current.active = false;
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (swipe.current.locked) event.preventDefault();
  }

  function endSwipePointer(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const started = swipe.current.active;
    const locked = swipe.current.locked;
    const dx = event.clientX - swipe.current.x;
    swipe.current = { active: false, locked: null, x: 0, y: 0 };
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!commit || !started || locked !== true) return;
    const delta = calendarSwipeMonthDelta(dx);
    if (!delta) return;
    suppressClick.current = true;
    goMonth(delta);
  }

  function onSwipeClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div
      className={`space-y-3 text-sm ${compact ? "" : "min-h-0 flex-1 overflow-y-auto"}`}
      dir="rtl"
      data-babitk-calendar="month"
      data-babitk-calendar-dragging={drag.dragging ? "true" : undefined}
      data-babitk-calendar-focus={selectedYmd || undefined}
      data-babitk-calendar-search={
        searching ? searchQuery.trim() || "match" : undefined
      }
    >
      <div className="flex items-center justify-between gap-2" dir="ltr">
        <button
          type="button"
          className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
          onClick={() => goMonth(-1)}
          aria-label="חודש קודם"
          data-babitk-calendar-nav="prev"
          data-babitk-calendar-nav-hover={drag.hoverNav === "prev" ? "true" : undefined}
        >
          ‹
        </button>
        <div className="text-center" dir="rtl">
          <p className="font-semibold text-slate-800">{hebrewMonthTitle(year, month)}</p>
          <p className="flex flex-wrap items-center justify-center gap-1 text-[11px] text-slate-400">
            {hebrewHeading ? <span data-babitk-hebrew-heading={hebrewHeading}>{hebrewHeading}</span> : null}
            <button
              type="button"
              aria-pressed={hebrewOn}
              data-babitk-hebrew-calendar={hebrewOn ? "on" : "off"}
              className={`rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-normal text-slate-500 shadow-none ${
                hebrewOn ? "" : "underline"
              }`}
              onClick={() => setHebrewOn(!hebrewOn)}
            >
              {hebrewOn ? "עברי" : "הצג עברי"}
            </button>
          </p>
          <p className="text-[11px] text-slate-500">
            {searching
              ? monthTaskCount > 0
                ? `${monthTaskCount} משימות מתאימות בחודש זה`
                : "אין משימות מתאימות בחודש זה"
              : monthTaskCount > 0
                ? `${monthTaskCount} משימות עם תאריך בחודש זה`
                : "אין משימות עם תאריך בחודש זה"}
          </p>
        </div>
        <button
          type="button"
          className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
          onClick={() => goMonth(1)}
          aria-label="חודש הבא"
          data-babitk-calendar-nav="next"
          data-babitk-calendar-nav-hover={drag.hoverNav === "next" ? "true" : undefined}
        >
          ›
        </button>
      </div>

      <div
        className="grid touch-pan-y grid-cols-7 gap-px rounded-lg border border-slate-200 bg-slate-200 text-center"
        data-babitk-calendar-swipe="true"
        onPointerDown={onSwipePointerDown}
        onPointerMove={onSwipePointerMove}
        onPointerUp={(event) => endSwipePointer(event, true)}
        onPointerCancel={(event) => endSwipePointer(event, false)}
        onClickCapture={onSwipeClickCapture}
      >
        {HEBREW_WEEKDAYS.map((label) => (
          <div
            key={label}
            className="bg-slate-50 py-1 text-[10px] font-semibold text-slate-500"
          >
            {label}
          </div>
        ))}
        {cells.map((cell) => {
          const dayTasks = byDay.get(cell.ymd) ?? [];
          const count = dayTasks.length;
          const selected = cell.ymd === selectedYmd;
          const today = cell.ymd === todayYmd;
          const searchHit = searching && count > 0;
          const hebrew = hebrewByDay?.get(cell.ymd) ?? null;
          const hebrewTip = hebrew ? hebrewDayTooltip(hebrew) : "";
          return (
            <button
              key={cell.ymd}
              type="button"
              data-babitk-calendar-day={cell.ymd}
              data-babitk-calendar-selected={selected ? "true" : undefined}
              data-babitk-calendar-search-day={searchHit ? "true" : undefined}
              title={hebrewTip || undefined}
              onClick={() => {
                setSelectedYmd(cell.ymd);
                if (!searching) return;
                window.requestAnimationFrame(() => {
                  const group = document.getElementById(`babitk-calendar-search-${cell.ymd}`);
                  if (group) {
                    group.scrollIntoView({ block: "nearest", behavior: "smooth" });
                    return;
                  }
                  const first = dayTasks[0];
                  if (!first) return;
                  document
                    .getElementById(`babitk-calendar-search-item-${first.item.id}`)
                    ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                });
              }}
              className={`relative min-h-[3rem] bg-white px-0.5 py-1 text-xs ${
                cell.inMonth ? "text-slate-800" : "text-slate-300"
              } ${selected ? "bg-blue-50 ring-1 ring-inset ring-blue-400" : ""} ${
                today && !selected ? "font-bold text-blue-700" : ""
              } ${
                drag.hoverYmd === cell.ymd
                  ? "!bg-green-100 shadow-[inset_0_0_0_3px_#16a34a]"
                  : ""
              }`}
              aria-pressed={selected}
              data-babitk-calendar-drop-hover={drag.hoverYmd === cell.ymd ? "true" : undefined}
              aria-label={`${cell.day}${hebrewTip ? `, ${hebrewTip}` : ""}${count ? `, ${count} משימות` : ""}`}
            >
              <span className="block px-0.5 leading-none">{cell.day}</span>
              {hebrew ? (
                <span className="mt-0.5 flex items-center justify-start gap-0.5 px-0.5">
                  <span
                    className={`min-w-0 truncate text-[9px] font-normal leading-none sm:text-[10px] ${
                      cell.inMonth ? "text-slate-400" : "text-slate-300"
                    }`}
                    data-babitk-hebrew-day={hebrew.cellLabel}
                  >
                    {hebrew.cellLabel}
                  </span>
                  {hebrew.marker ? (
                    <span
                      className={`h-1 w-1 shrink-0 rounded-full ${
                        hebrew.marker === "holiday" ? "bg-amber-500" : "bg-indigo-300"
                      }`}
                      data-babitk-hebrew-marker={hebrew.marker}
                    />
                  ) : null}
                </span>
              ) : null}
              {count > 0 ? (
                <span className="mt-0.5 flex justify-center gap-0.5">
                  {dayTasks.slice(0, 3).map((entry, index) => {
                    const recurring = entry.recurring;
                    return (
                      <span
                        key={`${entry.item.id}:${entry.dueIso}:${index}`}
                        data-babitk-calendar-dot={
                          searching ? "search" : recurring ? "recurring" : "once"
                        }
                        className={calendarDayDotClass(recurring, { searchHit: searching })}
                      />
                    );
                  })}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="space-y-1">
        {searching ? (
          searchHits.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">
              אין משימות מתאימות.
            </p>
          ) : (
            <div className="space-y-3" data-babitk-calendar-search-results="true">
              <p className="px-1 text-[11px] font-semibold text-slate-600">
                {`כל התוצאות (${searchHits.length})`}
              </p>
              {searchGroups.map((group) => (
                <div
                  key={group.ymd}
                  id={`babitk-calendar-search-${group.ymd}`}
                  data-babitk-calendar-search-group={group.ymd}
                  className={`space-y-1 rounded-lg ${
                    group.ymd === selectedYmd ? "ring-1 ring-inset ring-red-200" : ""
                  }`}
                >
                  <p className="px-1 text-[11px] font-medium text-red-700">
                    {isoDateToDdMmYyyy(group.ymd)}
                    {hebrewByDay?.get(group.ymd) ? (
                      <span className="mr-1 font-normal text-slate-400">
                        {hebrewDayTooltip(hebrewByDay.get(group.ymd)!)}
                      </span>
                    ) : null}
                  </p>
                  {group.hits.map((hit) => (
                    <CalendarDayTaskRow
                      key={`${hit.item.id}:${hit.dueIso}`}
                      rowId={`babitk-calendar-search-item-${hit.item.id}`}
                      item={hit.item}
                      dueIso={hit.dueIso}
                      extraDayCount={hit.extraDayCount}
                      onSelectItem={onSelectItem}
                      onArchive={onArchive}
                      onDelete={onDelete}
                      swipeDisabled={swipeDisabled}
                      swipePaused={drag.dragging}
                      dragSource={drag.activeId === hit.item.id}
                      onDragPointerDown={
                        dragEnabled && onRescheduleItem
                          ? (event) => drag.onPointerDown(hit.item.id, hit.ymd, event)
                          : undefined
                      }
                    />
                  ))}
                </div>
              ))}
            </div>
          )
        ) : (
          <>
            <HebrewDayDetail ymd={selectedYmd} mark={hebrewByDay?.get(selectedYmd) ?? null} />
            {selectedTasks.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">
                אין משימות ביום הזה. הוסיפו תאריך למשימה בלוח כדי שתופיע ביומן.
              </p>
            ) : (
              selectedTasks.map(({ item, dueIso }) => (
                <CalendarDayTaskRow
                  key={`${item.id}:${dueIso}`}
                  item={item}
                  dueIso={dueIso}
                  onSelectItem={onSelectItem}
                  onArchive={onArchive}
                  onDelete={onDelete}
                  swipeDisabled={swipeDisabled}
                  swipePaused={drag.dragging}
                  dragSource={drag.activeId === item.id}
                  onDragPointerDown={
                    dragEnabled && onRescheduleItem
                      ? (event) => drag.onPointerDown(item.id, selectedYmd, event)
                      : undefined
                  }
                />
              ))
            )}
          </>
        )}
      </div>
      {drag.ghost ? (() => {
        const ghostItem = itemsById.get(drag.ghost.itemId);
        const hoverYmd = drag.hoverYmd;
        const clock = ghostItem ? jerusalemClock(calendarItemDueIso(ghostItem) ?? "") : null;
        // 00:00 is how date-only tasks are stored, so the badge shows the date alone.
        const time = clock && clock !== "00:00" ? clock : null;
        return (
          <div
            className="pointer-events-none fixed z-[90] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm shadow-2xl"
            dir="rtl"
            data-babitk-calendar-drag-ghost="true"
            style={{
              left: drag.ghost.x + 12,
              top: drag.ghost.y + 12,
              maxWidth: Math.min(drag.ghost.width, 300),
              transform: "rotate(-2deg)",
              opacity: 0.96,
            }}
          >
            <p className="truncate font-semibold text-slate-800">
              {ghostItem?.title.trim() || "משימה"}
            </p>
            {hoverYmd ? (
              <span className="mt-1 inline-block rounded-full bg-green-600 px-2 py-0.5 text-xs font-semibold text-white">
                {calendarDropPreviewText(hoverYmd, time)}
              </span>
            ) : drag.hoverNav ? (
              <span className="mt-1 inline-block rounded-full bg-slate-600 px-2 py-0.5 text-xs font-semibold text-white">
                {drag.hoverNav === "prev" ? "חודש קודם…" : "חודש הבא…"}
              </span>
            ) : null}
          </div>
        );
      })() : null}
    </div>
  );
}
