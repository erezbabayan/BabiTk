import { useEffect, useMemo, useRef, useState, useCallback, type DragEvent, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { ArchivePanel } from "./ArchivePanel";
import { ColumnSearch } from "./ColumnSearch";
import { ColumnBoardHeader } from "./ColumnBoardHeader";
import { ColumnDropZone } from "./ColumnDropZone";
import { DraggableItemList, type DropSlot } from "./DraggableItemList";
import { MouseDragScroll, scrollAllBoardColumnsToTop } from "./MouseDragScroll";
import { ItemCard, ITEM_DRAG_MIME } from "./ItemCard";
import { SwipeableItemCard } from "./SwipeableItemCard";
import { TagFilter } from "./TagFilter";
import { PriorityFilter } from "./PriorityFilter";
import { DateScopeFilter } from "./DateScopeFilter";
import { TagWheelPicker } from "./TagWheelPicker";
import { TaskListsModal, type TaskListsModalMode } from "./TaskListsModal";
import { ListBoardIcon } from "./ListBoardIcon";
import { ReminderPicker } from "./ReminderPicker";
import { ReminderAlertModal } from "./ReminderAlertModal";
import { BoardBulkBar } from "./BoardBulkBar";
import { NotebookBoardSection } from "./NotebookBoardSection";
import { useItems } from "../hooks/useItems";
import { useDueDateReminderAlerts } from "../hooks/useDueDateReminderAlerts";
import { useBoardSelection } from "../hooks/useBoardSelection";
import { useConfirmDialog } from "../hooks/useConfirmDialog";
import { useTaskLists } from "../hooks/useTaskLists";
import { useUserTags } from "../hooks/useUserTags";
import {
  deleteItemConfirmMessage,
  deleteManyItemsConfirmMessage,
} from "../lib/confirm-copy";
import {
  applyBoardItemFilters,
  boardFiltersActive,
  isUnboundedBoardMatch,
  type BoardDateFilter,
} from "../lib/filter-items";
import { isPriorityItem } from "../lib/item-priority";
import { mergeSearchResults } from "../lib/unified-search";
import { undoTaskListItem } from "../lib/task-list-actions";
import { useBoardSearch } from "../hooks/useBoardSearch";
import { useBoardFilterTags } from "../hooks/useBoardFilterTags";
import { useTagCascadeSync } from "../hooks/useTagCascadeSync";
import { boardTasksForListSync } from "../lib/task-list-items";
import { boardSwipeActions, inboxSwipeActions } from "../lib/item-swipe-actions";
import { applyBoardDateSort, type BoardDateSortDirection } from "../lib/board-date-sort";
import {
  itemsForBulkAction,
  type BoardBulkAction,
  type BoardSelectScope,
} from "../lib/board-bulk-actions";
import { boardToolbarButtonClass, type BoardToolbarTone } from "../lib/board-toolbar";
import { listViewTitle, searchPlaceholder, type BoardTab } from "../lib/board-labels";
import { BoardDateSortButton } from "./BoardDateSortButton";
import { BoardMobileTabs } from "./BoardMobileTabs";
import { MAX_ITEM_TAGS, alignItemTagsWithDefinitions } from "../lib/tags";
import { getItemColumn, itemsInColumn, mergeTaskArchiveItems, sortColumnItems, type DashboardColumn } from "../lib/item-columns";
import { resolveInboxDragTransfer } from "../lib/item-board-actions";
import {
  BOARD_MOVE_UNDO_MS,
  boardMoveToastText,
  buildUndoMovePatch,
  resolveLongPressDrop,
  snapshotItemForUndo,
  type ItemMoveSnapshot,
} from "../lib/long-press-drag";
import { useLongPressBoardDrag } from "../hooks/useLongPressBoardDrag";
import {
  CALENDAR_RESCHEDULE_UNDO_MS,
  buildCalendarUndoPatch,
  calendarRescheduleToastText,
  planCalendarReschedule,
  snapshotCalendarReschedule,
  type CalendarRescheduleSnapshot,
} from "../lib/calendar-date-drag";
import { buildManualReminderPatch } from "../lib/resolve-item-reminder";
import { useIsDesktopBoard } from "../hooks/useMediaQuery";
import { useBoardItemViewOptional } from "../providers/BoardItemViewProvider";
import { resolveTaskBoardView } from "../lib/board-item-view";
import { itemIdFromOpenEvent, OPEN_ITEM_EVENT } from "../lib/user-notifications";
import {
  registerAlertSnoozeHandler,
  snoozeReminderAlert,
} from "../lib/reminder-alert-snooze";
import { alertSnoozeDueAt, effectiveTaskDueDate } from "../lib/resolve-item-reminder";
import type { AlertSnoozeKind } from "../lib/resolve-item-reminder";
import { ItemEditModal } from "./ItemEditModal";
import { TaskMonthCalendarLazy as TaskMonthCalendar } from "./lazy-screens";
import type { ChecklistEntry } from "../lib/checklist";
import type { MindtaskerItem } from "../types";
import {
  calendarChipFocusYmd,
  firstCalendarMatchYmd,
  OPEN_TASK_CALENDAR_EVENT,
  taskCalendarDayKey,
} from "../lib/task-calendar";
interface DashboardProps {
  userId: string;
  refreshTick?: number;
  /** Increment to reset board views (logo / home). */
  homeResetTick?: number;
}

export function Dashboard({ userId, refreshTick = 0, homeResetTick = 0 }: DashboardProps) {
  const { view: boardItemView, setView: setBoardItemView } = useBoardItemViewOptional();
  const swipeSquares = boardItemView === "squares";
  const isDesktop = useIsDesktopBoard();
  const [showArchive, setShowArchive] = useState(false);
  const [showTasksArchive, setShowTasksArchive] = useState(false);
  const [showNotesArchive, setShowNotesArchive] = useState(false);
  const [showTaskLists, setShowTaskLists] = useState(false);
  const {
    loading,
    convexUserId,
    inbox,
    todayTasks,
    completedTasks,
    notes,
    inboxArchive,
    notesArchive,
    toggleActionable,
    approveInboxItem,
    snoozeTask,
    clearReminder,
    markReminderFired,
    restoreArchiveItem,
    archiveItem,
    completeTask,
    deleteItem,
    restoreDeletedItem,
    restoreCompletedTask,
    editItem,
    updateTags,
    togglePriority,
    toggleChecklist,
    placeItem,
    updateItem,
    refresh,
  } = useItems(userId, undefined, {
    inboxArchive: showArchive || showTasksArchive || showTaskLists,
    notesArchive: showNotesArchive,
    completed: showTasksArchive || showTaskLists,
  });
  const { tags: userTags, addTag } = useUserTags();
  const taskLists = useTaskLists(userId);
  useTagCascadeSync(convexUserId);
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const {
    ids: selectedIds,
    scope: selectScope,
    busy: selectBusy,
    setBusy: setSelectBusy,
    isSelecting,
    enter: enterSelect,
    exit: exitSelect,
    toggle: toggleSelect,
    selectAll,
    clear: clearSelect,
    isSelected,
  } = useBoardSelection();

  const reminderItems = useMemo(
    () => [...inbox, ...todayTasks, ...notes],
    [inbox, todayTasks, notes],
  );
  const reminderItemsRef = useRef(reminderItems);
  reminderItemsRef.current = reminderItems;
  const dueReminders = useDueDateReminderAlerts(
    reminderItems,
    true,
    (item, fireAt) => markReminderFired(item as MindtaskerItem, fireAt),
  );

  useEffect(() => {
    registerAlertSnoozeHandler(async (itemId, kind) => {
      const found = reminderItemsRef.current.find((entry) => entry.id === itemId);
      if (!found) return;
      const original = effectiveTaskDueDate(found) ?? found.due_date;
      await snoozeTask(found, alertSnoozeDueAt(kind, new Date(), "Asia/Jerusalem", original));
    });
    return () => registerAlertSnoozeHandler(null);
  }, [snoozeTask]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") exitSelect();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exitSelect]);

  useEffect(() => {
    if (refreshTick > 0) void refresh();
  }, [refreshTick, refresh]);

  const [taskListsMode, setTaskListsMode] = useState<TaskListsModalMode>("create");
  const [mobileTab, setMobileTab] = useState<BoardTab>("inbox");
  const [tagByBoard, setTagByBoard] = useState<Record<DashboardColumn, string | null>>({
    inbox: null,
    today: null,
    notes: null,
  });
  const [priorityOnlyByBoard, setPriorityOnlyByBoard] = useState<Record<DashboardColumn, boolean>>({
    inbox: false,
    today: false,
    notes: false,
  });
  const [dateFilterByBoard, setDateFilterByBoard] = useState<Record<DashboardColumn, BoardDateFilter>>({
    inbox: "all",
    today: "all",
    notes: "all",
  });
  const inboxSearch = useBoardSearch("inbox");
  const todaySearch = useBoardSearch("today");
  const notesSearch = useBoardSearch("notes");
  const [inboxDateSort, setInboxDateSort] = useState<BoardDateSortDirection>(null);
  const [todayDateSort, setTodayDateSort] = useState<BoardDateSortDirection>(null);
  const [notesDateSort, setNotesDateSort] = useState<BoardDateSortDirection>(null);
  const [snoozeItem, setSnoozeItem] = useState<MindtaskerItem | null>(null);
  const [undoComplete, setUndoComplete] = useState<MindtaskerItem | null>(null);
  const [focusEditItem, setFocusEditItem] = useState<MindtaskerItem | null>(null);
  const [showTaskCalendar, setShowTaskCalendar] = useState(true);
  useEffect(() => {
    if (!undoComplete) return;
    const timer = window.setTimeout(() => setUndoComplete(null), 8000);
    return () => window.clearTimeout(timer);
  }, [undoComplete]);

  useEffect(() => {
    function onOpenItem(event: Event) {
      const itemId = itemIdFromOpenEvent(event);
      if (!itemId) return;
      const found = boardItemsByIdRef.current.get(itemId);
      if (!found) return;
      const column = getItemColumn(found);
      if (column) setMobileTab(column);
      setFocusEditItem(found);
    }
    window.addEventListener(OPEN_ITEM_EVENT, onOpenItem);
    return () => window.removeEventListener(OPEN_ITEM_EVENT, onOpenItem);
  }, []);

  useEffect(() => {
    function onOpenCalendar() {
      setShowTaskCalendar(true);
      setShowTasksArchive(false);
      setMobileTab("today");
    }
    window.addEventListener(OPEN_TASK_CALENDAR_EVENT, onOpenCalendar);
    return () => window.removeEventListener(OPEN_TASK_CALENDAR_EVENT, onOpenCalendar);
  }, []);

  const completeWithUndo = useCallback(
    async (item: MindtaskerItem) => {
      await completeTask(item);
      setUndoComplete(item);
    },
    [completeTask],
  );
  const [tagPickerItem, setTagPickerItem] = useState<MindtaskerItem | null>(null);
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DashboardColumn | null>(null);
  const [dropSlot, setDropSlot] = useState<DropSlot | null>(null);
  const draggingIdRef = useRef<string | null>(null);
  const dropHandledRef = useRef(false);
  const dragStartXRef = useRef(0);
  const lastDragXRef = useRef(0);
  const boardItemsByIdRef = useRef(new Map<string, MindtaskerItem>());

  const inboxWideMatch = isUnboundedBoardMatch({
    query: inboxSearch.activeQuery,
    tag: tagByBoard.inbox,
  });
  const inboxListDateFilter = inboxWideMatch ? "all" : dateFilterByBoard.inbox;
  const filteredInbox = useMemo(
    () =>
      applyBoardDateSort(
        applyBoardItemFilters(
          mergeSearchResults(inbox, inboxSearch.activeQuery, inboxSearch.semanticHits),
          tagByBoard.inbox,
          priorityOnlyByBoard.inbox,
          inboxListDateFilter,
        ),
        inboxDateSort,
      ),
    [inbox, inboxSearch.activeQuery, inboxSearch.semanticHits, tagByBoard.inbox, priorityOnlyByBoard.inbox, inboxListDateFilter, inboxDateSort],
  );
  const filteredInboxArchive = useMemo(
    () =>
      applyBoardDateSort(
        applyBoardItemFilters(
          mergeSearchResults(inboxArchive, inboxSearch.activeQuery, inboxSearch.semanticHits),
          tagByBoard.inbox,
          priorityOnlyByBoard.inbox,
          inboxListDateFilter,
        ),
        inboxDateSort,
      ),
    [inboxArchive, inboxSearch.activeQuery, inboxSearch.semanticHits, tagByBoard.inbox, priorityOnlyByBoard.inbox, inboxListDateFilter, inboxDateSort],
  );
  const todayWideMatch = isUnboundedBoardMatch({
    query: todaySearch.activeQuery,
    tag: tagByBoard.today,
  });
  const todayListDateFilter = todayWideMatch ? "all" : dateFilterByBoard.today;
  const calendarDateFilter =
    todayWideMatch ||
    dateFilterByBoard.today === "today" ||
    dateFilterByBoard.today === "tomorrow"
      ? "all"
      : dateFilterByBoard.today;
  const filteredTodayTasks = useMemo(
    () =>
      applyBoardDateSort(
        applyBoardItemFilters(
          mergeSearchResults(todayTasks, todaySearch.activeQuery, todaySearch.semanticHits),
          tagByBoard.today,
          priorityOnlyByBoard.today,
          todayListDateFilter,
        ),
        todayDateSort,
      ),
    [
      todayTasks,
      todaySearch.activeQuery,
      todaySearch.semanticHits,
      tagByBoard.today,
      priorityOnlyByBoard.today,
      todayListDateFilter,
      todayDateSort,
    ],
  );
  const calendarBoardItems = useMemo(
    () =>
      applyBoardItemFilters(
        mergeSearchResults(
          [...inbox, ...todayTasks, ...notes],
          todaySearch.activeQuery,
          todaySearch.semanticHits,
        ),
        tagByBoard.today,
        priorityOnlyByBoard.today,
        calendarDateFilter,
      ),
    [
      inbox,
      todayTasks,
      notes,
      todaySearch.activeQuery,
      todaySearch.semanticHits,
      tagByBoard.today,
      priorityOnlyByBoard.today,
      calendarDateFilter,
    ],
  );
  const calendarSearchFocusYmd = useMemo(() => {
    if (!todayWideMatch) return null;
    const today = taskCalendarDayKey(new Date());
    if (!today) return null;
    return firstCalendarMatchYmd(calendarBoardItems, today);
  }, [calendarBoardItems, todayWideMatch]);
  const taskArchiveItems = useMemo(
    () => mergeTaskArchiveItems(inboxArchive, completedTasks),
    [inboxArchive, completedTasks],
  );
  const filteredTasksArchive = useMemo(
    () =>
      applyBoardDateSort(
        applyBoardItemFilters(
          mergeSearchResults(taskArchiveItems, todaySearch.activeQuery, todaySearch.semanticHits),
          tagByBoard.today,
          priorityOnlyByBoard.today,
          todayListDateFilter,
        ),
        todayDateSort,
      ),
    [
      taskArchiveItems,
      todaySearch.activeQuery,
      todaySearch.semanticHits,
      tagByBoard.today,
      priorityOnlyByBoard.today,
      todayListDateFilter,
      todayDateSort,
    ],
  );
  const notesWideMatch = isUnboundedBoardMatch({
    query: notesSearch.activeQuery,
    tag: tagByBoard.notes,
  });
  const notesListDateFilter = notesWideMatch ? "all" : dateFilterByBoard.notes;
  const filteredNotes = useMemo(
    () =>
      applyBoardDateSort(
        applyBoardItemFilters(
          mergeSearchResults(notes, notesSearch.activeQuery, notesSearch.semanticHits),
          tagByBoard.notes,
          priorityOnlyByBoard.notes,
          notesListDateFilter,
        ),
        notesDateSort,
      ),
    [notes, notesSearch.activeQuery, notesSearch.semanticHits, tagByBoard.notes, priorityOnlyByBoard.notes, notesListDateFilter, notesDateSort],
  );
  const filteredNotesArchive = useMemo(
    () =>
      applyBoardDateSort(
        applyBoardItemFilters(
          mergeSearchResults(notesArchive, notesSearch.activeQuery, notesSearch.semanticHits),
          tagByBoard.notes,
          priorityOnlyByBoard.notes,
          notesListDateFilter,
        ),
        notesDateSort,
      ),
    [notesArchive, notesSearch.activeQuery, notesSearch.semanticHits, tagByBoard.notes, priorityOnlyByBoard.notes, notesListDateFilter, notesDateSort],
  );

  const filterTags = useBoardFilterTags();

  function renderBoardFilters(board: DashboardColumn) {
    return (
      <div className="board-chips-wrap" data-board-filters={board}>
        <div className="board-chips">
          <DateScopeFilter
            value={dateFilterByBoard[board]}
            onChange={(value) =>
              setDateFilterByBoard((current) => ({ ...current, [board]: value }))
            }
          />
          <PriorityFilter
            active={priorityOnlyByBoard[board]}
            onToggle={(active) =>
              setPriorityOnlyByBoard((current) => ({ ...current, [board]: active }))
            }
          />
        </div>
      </div>
    );
  }

  function renderTagOverflow(board: DashboardColumn, tone: BoardToolbarTone) {
    return (
      <TagFilter
        tags={filterTags}
        selected={tagByBoard[board]}
        onSelect={(tag) => setTagByBoard((current) => ({ ...current, [board]: tag }))}
        userTags={userTags}
        tone={tone}
      />
    );
  }

  function boardListFiltered(board: DashboardColumn, query: string) {
    return boardFiltersActive({
      query,
      tag: tagByBoard[board],
      priorityOnly: priorityOnlyByBoard[board],
      dateFilter: dateFilterByBoard[board],
    });
  }

  useEffect(() => {
    setTagByBoard((current) => {
      let changed = false;
      const next = { ...current };
      (Object.keys(next) as DashboardColumn[]).forEach((board) => {
        const selected = next[board];
        if (selected && !filterTags.includes(selected)) {
          next[board] = null;
          changed = true;
        }
      });
      return changed ? next : current;
    });
  }, [filterTags]);

  const activeTaskListsCount = useMemo(
    () => taskLists.lists.filter((list) => list.status === "active").length,
    [taskLists.lists],
  );

  const boardTasksForLists = useMemo(
    () =>
      boardTasksForListSync({
        todayTasks,
        completedTasks,
        archivedTasks: inboxArchive,
      }),
    [todayTasks, completedTasks, inboxArchive],
  );

  const inboxById = useMemo(
    () => new Map(filteredInbox.map((item) => [item.id, item])),
    [filteredInbox],
  );
  const todayById = useMemo(
    () => new Map(filteredTodayTasks.map((item) => [item.id, item])),
    [filteredTodayTasks],
  );
  const notesById = useMemo(
    () => new Map(filteredNotes.map((item) => [item.id, item])),
    [filteredNotes],
  );
  boardItemsByIdRef.current = new Map(
    [...inbox, ...todayTasks, ...notes, ...completedTasks, ...inboxArchive, ...notesArchive].map(
      (item) => [item.id, item],
    ),
  );

  useEffect(() => {
    if (!draggingId) return;
    function trackDragX(event: globalThis.DragEvent) {
      lastDragXRef.current = event.clientX;
    }
    window.addEventListener("dragover", trackDragX);
    return () => window.removeEventListener("dragover", trackDragX);
  }, [draggingId]);

  function logItemActionError(label: string, error: unknown) {
    console.error(label, error);
  }

  const inboxReorderDisabled = Boolean(
    inboxSearch.activeQuery.trim() ||
      tagByBoard.inbox ||
      priorityOnlyByBoard.inbox ||
      dateFilterByBoard.inbox !== "all" ||
      inboxDateSort,
  );
  const todayReorderDisabled = Boolean(
    todaySearch.activeQuery.trim() ||
      tagByBoard.today ||
      priorityOnlyByBoard.today ||
      dateFilterByBoard.today !== "all" ||
      todayDateSort,
  );
  const notesReorderDisabled = Boolean(
    notesSearch.activeQuery.trim() ||
      tagByBoard.notes ||
      priorityOnlyByBoard.notes ||
      dateFilterByBoard.notes !== "all" ||
      notesDateSort,
  );

  function clearDragState() {
    setDraggingId(null);
    setDropTarget(null);
    setDropSlot(null);
  }

  const resetHomeView = useCallback(() => {
    setShowArchive(false);
    setShowTasksArchive(false);
    setShowNotesArchive(false);
    setShowTaskLists(false);
    setShowTaskCalendar(true);
    setTaskListsMode("create");
    setMobileTab("inbox");
    setTagByBoard({ inbox: null, today: null, notes: null });
    setPriorityOnlyByBoard({ inbox: false, today: false, notes: false });
    setDateFilterByBoard({ inbox: "all", today: "all", notes: "all" });
    setInboxDateSort(null);
    setTodayDateSort(null);
    setNotesDateSort(null);
    inboxSearch.clear();
    todaySearch.clear();
    notesSearch.clear();
    setSnoozeItem(null);
    setTagPickerItem(null);
    setTagDraft([]);
    exitSelect();
    clearDragState();
    scrollAllBoardColumnsToTop();
  }, [inboxSearch.clear, todaySearch.clear, notesSearch.clear, exitSelect]);

  useEffect(() => {
    if (homeResetTick < 1) return;
    resetHomeView();
  }, [homeResetTick, resetHomeView]);

  function bindDrag(item: MindtaskerItem) {
    if (!isDesktop || selectScope) {
      return {
        draggable: false as const,
        isDragging: false,
        onDragStart: undefined,
        onDragEnd: undefined,
      };
    }
    return {
      draggable: true as const,
      isDragging: draggingId === item.id,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.setData(ITEM_DRAG_MIME, item.id);
        e.dataTransfer.setData("text/plain", item.id);
        e.dataTransfer.effectAllowed = "move";
        const card = e.currentTarget.closest("article[data-item-drag-root]");
        const dragImage = card instanceof HTMLElement ? card : e.currentTarget;
        if (dragImage instanceof HTMLElement) {
          e.dataTransfer.setDragImage(dragImage, dragImage.offsetWidth / 2, 20);
        }
        dropHandledRef.current = false;
        draggingIdRef.current = item.id;
        dragStartXRef.current = e.clientX;
        lastDragXRef.current = e.clientX;
        setDraggingId(item.id);
      },
      onDragEnd: (e: DragEvent) => {
        e.stopPropagation();
        const id = draggingIdRef.current;
        const dropped = dropHandledRef.current;
        const startX = dragStartXRef.current;
        const endX = lastDragXRef.current || e.clientX;
        const dragged = id ? boardItemsByIdRef.current.get(id) : undefined;
        draggingIdRef.current = null;
        dropHandledRef.current = false;
        clearDragState();
        if (dropped || !dragged) return;
        const decision = resolveInboxDragTransfer({
          sourceColumn: getItemColumn(dragged),
          dropColumn: null,
          startX,
          endX,
        });
        if (decision === "approve") {
          const approvedTarget = dragged.is_actionable ? "today" : "notes";
          void approveInboxItem(dragged)
            .then(() => offerMoveUndo(dragged, approvedTarget))
            .catch((error) => {
              logItemActionError("approveInboxItem failed", error);
            });
        }
      },
    };
  }

  // Undo for cross-board drag moves (grip handle + long-press).
  const [moveUndo, setMoveUndo] = useState<{
    snapshot: ItemMoveSnapshot;
    target: DashboardColumn;
  } | null>(null);
  const moveUndoRef = useRef(moveUndo);
  moveUndoRef.current = moveUndo;

  useEffect(() => {
    if (!moveUndo) return;
    const timer = window.setTimeout(() => setMoveUndo(null), BOARD_MOVE_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [moveUndo]);

  function offerMoveUndo(before: MindtaskerItem, target: DashboardColumn) {
    const source = getItemColumn(before);
    if (!source || source === target) return;
    setMoveUndo({ snapshot: snapshotItemForUndo(before), target });
  }

  async function undoBoardMove() {
    const pending = moveUndoRef.current;
    if (!pending) return;
    setMoveUndo(null);
    try {
      await updateItem(pending.snapshot.id, buildUndoMovePatch(pending.snapshot));
    } catch (error) {
      logItemActionError("undoBoardMove failed", error);
    }
  }

  // Calendar view: long-press drag a task onto a day cell to reschedule.
  const [calendarUndo, setCalendarUndo] = useState<{
    snapshot: CalendarRescheduleSnapshot;
    targetYmd: string;
    recurring: boolean;
  } | null>(null);
  const calendarUndoRef = useRef(calendarUndo);
  calendarUndoRef.current = calendarUndo;

  useEffect(() => {
    if (!calendarUndo) return;
    const timer = window.setTimeout(() => setCalendarUndo(null), CALENDAR_RESCHEDULE_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [calendarUndo]);

  async function rescheduleFromCalendar(
    item: MindtaskerItem,
    occurrenceYmd: string,
    targetYmd: string,
  ) {
    const plan = planCalendarReschedule(item, occurrenceYmd, targetYmd);
    if (plan.kind !== "move") return;
    const snapshot = snapshotCalendarReschedule(item);
    try {
      const reminder = buildManualReminderPatch(item, plan.dueIso);
      await updateItem(item.id, {
        ...reminder,
        last_interacted_at: new Date().toISOString(),
      });
      setMoveUndo(null);
      setCalendarUndo({ snapshot, targetYmd: plan.targetYmd, recurring: plan.recurring });
    } catch (error) {
      logItemActionError("rescheduleFromCalendar failed", error);
    }
  }

  async function undoCalendarReschedule() {
    const pending = calendarUndoRef.current;
    if (!pending) return;
    setCalendarUndo(null);
    try {
      await updateItem(pending.snapshot.id, buildCalendarUndoPatch(pending.snapshot));
    } catch (error) {
      logItemActionError("undoCalendarReschedule failed", error);
    }
  }

  // Desktop mouse/pen (Phase 1) and narrow/touch web onto the board tabs (Phase 3).
  const longPressEnabled = !selectScope;
  const longPress = useLongPressBoardDrag({
    enabled: longPressEnabled,
    onHover: (column) => setDropTarget(column),
    onDrop: (itemId, hit) => handleLongPressDrop(itemId, hit),
  });
  const longPressActive = longPress.activeId !== null;

  function handleLongPressDrop(
    itemId: string,
    hit: { column: DashboardColumn; beforeId: string | null } | null,
  ) {
    setDropTarget(null);
    setDropSlot(null);
    const item = boardItemsByIdRef.current.get(itemId);
    if (!item || !hit) return;
    const source = getItemColumn(item);
    const reorderDisabled =
      hit.column === "inbox"
        ? inboxReorderDisabled
        : hit.column === "today"
          ? todayReorderDisabled
          : notesReorderDisabled;
    const decision = resolveLongPressDrop({
      itemId,
      sourceColumn: source,
      hit,
      reorderDisabled: Boolean(reorderDisabled),
      sourceOrder:
        source === hit.column
          ? sortColumnItems(itemsInColumn(itemsForUndoLookup(), source)).map((entry) => entry.id)
          : undefined,
    });
    if (decision.kind === "cancel") return;
    if (decision.kind === "move") offerMoveUndo(item, decision.column);
    void placeItem(itemId, decision.column, decision.beforeId).catch((error) => {
      logItemActionError("longPressDrop failed", error);
    });
  }

  function itemsForUndoLookup(): MindtaskerItem[] {
    return [...boardItemsByIdRef.current.values()];
  }

  function bindLongPress(item: MindtaskerItem) {
    if (!longPressEnabled) return {};
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) =>
        longPress.onPointerDown(item.id, event),
    };
  }

  function wrapLongPress(item: MindtaskerItem, node: ReactNode) {
    if (!longPressEnabled) return node;
    return (
      <div
        {...bindLongPress(item)}
        className={swipeSquares ? "flex h-full min-h-0 w-full flex-col" : undefined}
        data-long-press-drag-source={longPress.activeId === item.id ? "true" : undefined}
      >
        {node}
      </div>
    );
  }

  function handlePlaceDrop(column: DashboardColumn, beforeId: string | null) {
    const id = draggingIdRef.current ?? draggingId;
    const dragged = id ? boardItemsByIdRef.current.get(id) : undefined;
    dropHandledRef.current = true;
    draggingIdRef.current = null;
    const decision = dragged
      ? resolveInboxDragTransfer({
          sourceColumn: getItemColumn(dragged),
          dropColumn: column,
          startX: dragStartXRef.current,
          endX: lastDragXRef.current,
        })
      : "none";
    clearDragState();
    if (!id || !dragged) return;
    if (decision === "approve") {
      const approvedTarget = dragged.is_actionable ? "today" : "notes";
      void approveInboxItem(dragged)
        .then(() => offerMoveUndo(dragged, approvedTarget))
        .catch((error) => {
          logItemActionError("approveInboxItem failed", error);
        });
      return;
    }
    const before = dragged;
    void placeItem(id, column, beforeId)
      .then(() => offerMoveUndo(before, column))
      .catch((error) => {
        logItemActionError("placeItem failed", error);
      });
  }

  function handleColumnDrop(target: DashboardColumn) {
    const beforeId = dropSlot?.column === target ? dropSlot.beforeId : null;
    handlePlaceDrop(target, beforeId);
  }

  async function persistTagDraft(item: MindtaskerItem) {
    const aligned = alignItemTagsWithDefinitions(tagDraft, userTags);
    await updateTags(item, aligned);
  }

  function openTagPicker(item: MindtaskerItem) {
    if (tagPickerItem?.id === item.id) {
      void persistTagDraft(item).then(() => setTagPickerItem(null));
      return;
    }
    if (tagPickerItem) {
      void persistTagDraft(tagPickerItem).catch(() => {});
    }
    setTagPickerItem(item);
    setTagDraft(alignItemTagsWithDefinitions(item.tags ?? [], userTags));
  }

  function handleToggleTag(tagName: string) {
    setTagDraft((current) => {
      if (current.includes(tagName)) {
        return current.filter((t) => t !== tagName);
      }
      if (current.length >= MAX_ITEM_TAGS) return current;
      return [...current, tagName];
    });
  }

  function handleCloseTagPicker() {
    if (tagPickerItem) {
      void persistTagDraft(tagPickerItem).then(() => setTagPickerItem(null));
      return;
    }
    setTagPickerItem(null);
  }

  async function handleCreateTag(name: string, color: string) {
    await addTag(name, color);
  }

  function bindItemChrome(item: MindtaskerItem) {
    const open = tagPickerItem?.id === item.id;
    return {
      onTagPress: () => openTagPicker(item),
      tagPickerOpen: open,
      tagsOverride: open ? tagDraft : undefined,
      onTogglePriority: () => void togglePriority(item, !isPriorityItem(item)),
      onToggleChecklist: (checklist: ChecklistEntry[]) => {
        void toggleChecklist(item, checklist);
      },
    };
  }

  function bindSelect(scope: BoardSelectScope, item: MindtaskerItem) {
    const selecting = isSelecting(scope);
    return {
      selecting,
      selected: selecting && isSelected(item.id),
      onToggleSelect: selecting ? () => toggleSelect(item.id) : undefined,
    };
  }

  function selectToggleButton(scope: BoardSelectScope, tone: BoardToolbarTone) {
    const selecting = isSelecting(scope);
    return (
      <button
        type="button"
        aria-pressed={selecting}
        onClick={() => (selecting ? exitSelect() : enterSelect(scope))}
        className={boardToolbarButtonClass(tone, selecting)}
      >
        {selecting ? "סיום" : "בחר"}
      </button>
    );
  }

  async function handleBulkAction(
    list: MindtaskerItem[],
    action: BoardBulkAction,
  ) {
    const selected = list.filter((item) => selectedIds.has(item.id));
    const targets = itemsForBulkAction(selected, action);
    if (targets.length === 0) return;
    if (action === "delete") {
      const ok = await requestConfirm({
        title: "מחיקה",
        message: deleteManyItemsConfirmMessage(targets.length),
        confirmLabel: "מחק",
        cancelLabel: "ביטול",
        variant: "danger",
      });
      if (!ok) return;
    }
    setSelectBusy(true);
    try {
      for (const item of targets) {
        try {
          switch (action) {
            case "complete":
              await completeWithUndo(item);
              break;
            case "archive":
              await archiveItem(item);
              break;
            case "restore":
              if (item.status === "completed") await restoreCompletedTask(item);
              else await restoreArchiveItem(item);
              break;
            case "delete":
              await deleteItem(item);
              break;
            case "convertToNote":
            case "convertToTask":
              await toggleActionable(item);
              break;
            case "sendToBoard":
              await approveInboxItem(item);
              break;
          }
        } catch (error) {
          logItemActionError(`bulk ${action} failed`, error);
        }
      }
      clearSelect();
    } finally {
      setSelectBusy(false);
    }
  }

  function renderBulkBar(
    scope: BoardSelectScope,
    list: MindtaskerItem[],
    tone: BoardToolbarTone,
  ) {
    if (!isSelecting(scope)) return null;
    return (
      <BoardBulkBar
        items={list.filter((item) => selectedIds.has(item.id))}
        total={list.length}
        busy={selectBusy}
        tone={tone}
        onSelectAll={() => selectAll(list.map((item) => item.id))}
        onClear={clearSelect}
        onExit={exitSelect}
        onAction={(action) => void handleBulkAction(list, action)}
      />
    );
  }

  function renderInboxItem(itemId: string) {
    const item = inboxById.get(itemId);
    if (!item) return null;
    const selecting = isSelecting("inbox-active");
    const swipe = inboxSwipeActions(
      item,
      () => {
        void approveInboxItem(item).catch((error) => {
          logItemActionError("approveInboxItem failed", error);
        });
      },
      () => confirmDelete(item),
    );
    return wrapLongPress(
      item,
      <SwipeableItemCard
        leftAction={swipe.left}
        rightAction={swipe.right}
        squares={swipeSquares}
        disabled={selecting || longPressActive}
      >
        <ItemCard
          item={item}
          boardAccent="inbox"
          userTags={userTags}
          {...bindDrag(item)}
          {...bindItemChrome(item)}
          {...bindSelect("inbox-active", item)}
          onEdit={(patch) => editItem(item, patch)}
          onToggleType={() => {
            void toggleActionable(item).catch((error) => {
              logItemActionError("toggleActionable failed", error);
            });
          }}
        />
      </SwipeableItemCard>,
    );
  }

  function renderTodayItem(itemId: string) {
    const item = todayById.get(itemId);
    if (!item) return null;
    const selecting = isSelecting("today-active");
    const swipe = boardSwipeActions(
      () => void archiveItem(item),
      () => confirmDelete(item),
      "tasks",
    );
    return wrapLongPress(
      item,
      <SwipeableItemCard
        leftAction={swipe.left}
        rightAction={swipe.right}
        squares={swipeSquares}
        disabled={selecting || longPressActive}
      >
        <ItemCard
          item={item}
          boardAccent="today"
          userTags={userTags}
          {...bindDrag(item)}
          {...bindItemChrome(item)}
          {...bindSelect("today-active", item)}
          onEdit={(patch) => editItem(item, patch)}
          onToggleType={() => {
            void toggleActionable(item).catch((error) => {
              logItemActionError("toggleActionable failed", error);
            });
          }}
          onSnooze={() => setSnoozeItem(item)}
          onComplete={item.is_actionable ? () => void completeWithUndo(item) : undefined}
        />
      </SwipeableItemCard>,
    );
  }

  function renderNoteItem(itemId: string) {
    const item = notesById.get(itemId);
    if (!item) return null;
    const selecting = isSelecting("notes-active");
    const swipe = boardSwipeActions(
      () => void archiveItem(item),
      () => confirmDelete(item),
      "notes",
    );
    return wrapLongPress(
      item,
      <SwipeableItemCard
        leftAction={swipe.left}
        rightAction={swipe.right}
        squares={swipeSquares}
        disabled={selecting || longPressActive}
      >
        <ItemCard
          item={item}
          boardAccent="notes"
          compact
          userTags={userTags}
          {...bindDrag(item)}
          {...bindItemChrome(item)}
          {...bindSelect("notes-active", item)}
          onEdit={(patch) => editItem(item, patch)}
          onToggleType={() => {
            void toggleActionable(item).catch((error) => {
              logItemActionError("toggleActionable failed", error);
            });
          }}
          onSnooze={() => setSnoozeItem(item)}
          onComplete={item.is_actionable ? () => void completeWithUndo(item) : undefined}
        />
      </SwipeableItemCard>,
    );
  }

  async function confirmDelete(item: MindtaskerItem) {
    const ok = await requestConfirm({
      title: "מחיקה",
      message: deleteItemConfirmMessage(item.title),
      confirmLabel: "מחק",
      cancelLabel: "ביטול",
      variant: "danger",
    });
    if (ok) void deleteItem(item);
  }

  const dragging = draggingId !== null || longPressActive;
  const todayListView: "active" | "archive" | "completed" = showTasksArchive
    ? "archive"
    : "active";
  const taskArchiveCount = taskArchiveItems.length;
  const todayItemCount =
    todayListView === "archive" ? taskArchiveCount : todayTasks.length;
  const inboxItemCount = showArchive ? inboxArchive.length : inbox.length;
  const notesItemCount = showNotesArchive ? notesArchive.length : notes.length;

  return (
    <>
      {confirmDialog}
      <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
        {!isDesktop ? (
          <BoardMobileTabs
            active={mobileTab}
            onChange={setMobileTab}
            dragActive={longPressActive}
            hoverColumn={longPressActive ? dropTarget : null}
            sourceColumn={
              longPress.activeId && boardItemsByIdRef.current.get(longPress.activeId)
                ? getItemColumn(boardItemsByIdRef.current.get(longPress.activeId)!)
                : null
            }
            counts={{
              inbox: inbox.length,
              today: todayTasks.length,
              notes: notes.length,
            }}
          />
        ) : null}
        <div
          className={
            isDesktop
              ? "grid min-h-0 w-full flex-1 grid-cols-3 grid-rows-1 gap-3 overflow-hidden p-3"
              : "grid min-h-0 w-full flex-1 grid-cols-1 grid-rows-1 gap-2 overflow-hidden p-1 sm:p-2"
          }
          data-board-layout={isDesktop ? "desktop-triple" : "mobile-single"}
        >
        <NotebookBoardSection
          tone="slate"
          active={isDesktop || mobileTab === "inbox"}
          tabTitle={listViewTitle(
            "inbox",
            showArchive ? "archive" : "active",
            inboxItemCount,
          )}
        >
          {showArchive ? (
            <>
              <ColumnBoardHeader
                title={listViewTitle("inbox", "archive", inboxItemCount)}
                titleClassName=""
                markTone="slate"
                notebookLayout
                dateSort={
                  <BoardDateSortButton
                    direction={inboxDateSort}
                    onDirectionChange={setInboxDateSort}
                    tone="slate"
                  />
                }
                search={
                  <ColumnSearch
                    value={inboxSearch.input}
                    onChange={inboxSearch.setInput}
                    activeQuery={inboxSearch.activeQuery}
                    onSearch={() => void inboxSearch.search()}
                    onClear={inboxSearch.clear}
                    placeholder={searchPlaceholder("inbox", "archive")}
                    tone="slate"
                    loading={inboxSearch.loading}
                  />
                }
                toolbarExtra={selectToggleButton("inbox-archive", "slate")}
                action={
                  <button
                    type="button"
                    onClick={() => {
                      exitSelect();
                      setShowArchive(false);
                    }}
                    className={boardToolbarButtonClass("slate", true)}
                  >
                    חזור
                  </button>
                }
                toolbarOverflow={renderTagOverflow("inbox", "slate")}
                filters={renderBoardFilters("inbox")}
              />
              {renderBulkBar("inbox-archive", filteredInboxArchive, "slate")}
              <ColumnDropZone
                column="inbox"
                active={false}
                dragging={false}
                onActivate={setDropTarget}
                onDeactivate={() => setDropTarget(null)}
                onDrop={handleColumnDrop}
                className="flex min-h-0 flex-1 flex-col"
              >
                <MouseDragScroll>
                  <ArchivePanel
                    variant="inbox"
                    items={filteredInboxArchive}
                    onRestore={(item) => void restoreArchiveItem(item)}
                    onDelete={confirmDelete}
                    onEdit={(item, patch) => editItem(item, patch)}
                    onTagPress={openTagPicker}
                    onTogglePriority={(item) =>
                      void togglePriority(item, !isPriorityItem(item))
                    }
                    tagPickerOpenId={tagPickerItem?.id ?? null}
                    tagsOverrideForItem={(item) =>
                      tagPickerItem?.id === item.id ? tagDraft : undefined
                    }
                    userTags={userTags}
                    selecting={isSelecting("inbox-archive")}
                    selectedIds={selectedIds}
                    onToggleSelect={(item) => toggleSelect(item.id)}
                  />
                </MouseDragScroll>
              </ColumnDropZone>
            </>
          ) : (
            <>
              <ColumnBoardHeader
                title={listViewTitle("inbox", "active", inboxItemCount)}
                titleClassName=""
                markTone="slate"
                notebookLayout
                dateSort={
                  <BoardDateSortButton
                    direction={inboxDateSort}
                    onDirectionChange={setInboxDateSort}
                    tone="slate"
                  />
                }
                search={
                  <ColumnSearch
                    value={inboxSearch.input}
                    onChange={inboxSearch.setInput}
                    activeQuery={inboxSearch.activeQuery}
                    onSearch={() => void inboxSearch.search()}
                    onClear={inboxSearch.clear}
                    placeholder={searchPlaceholder("inbox", "active")}
                    tone="slate"
                    loading={inboxSearch.loading}
                  />
                }
                toolbarExtra={selectToggleButton("inbox-active", "slate")}
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setShowArchive(true);
                      setShowNotesArchive(false);
                      exitSelect();
                    }}
                    className={boardToolbarButtonClass("slate")}
                  >
                    {`ארכיון ${inboxArchive.length}`}
                  </button>
                }
                toolbarOverflow={renderTagOverflow("inbox", "slate")}
                filters={renderBoardFilters("inbox")}
              />
              {renderBulkBar("inbox-active", filteredInbox, "slate")}
              <ColumnDropZone
                column="inbox"
                active={dropTarget === "inbox" && dragging}
                dragging={dragging}
                onActivate={setDropTarget}
                onDeactivate={() => setDropTarget(null)}
                onDrop={handleColumnDrop}
                className="flex min-h-0 flex-1 flex-col"
              >
                <MouseDragScroll>
                  <DraggableItemList
                    column="inbox"
                    items={filteredInbox}
                    draggingId={draggingId}
                    dropSlot={dropSlot}
                    disabled={inboxReorderDisabled || Boolean(selectScope)}
                    emptyMessage={
                      <p className="text-sm text-slate-400">
                        {boardListFiltered("inbox", inboxSearch.activeQuery)
                          ? "אין תוצאות לסינון"
                          : dragging
                            ? "שחרר כאן להעברה למחברת"
                            : "המחברת ריקה 🎉"}
                      </p>
                    }
                    onDragStart={() => {}}
                    onDragEnd={clearDragState}
                    onDropSlotChange={setDropSlot}
                    onDrop={(slot) => handlePlaceDrop(slot.column, slot.beforeId)}
                    renderItem={renderInboxItem}
                  />
                </MouseDragScroll>
              </ColumnDropZone>
            </>
          )}
        </NotebookBoardSection>

        <NotebookBoardSection
          tone="blue"
          active={isDesktop || mobileTab === "today"}
          tabTitle={listViewTitle("today", todayListView, todayItemCount)}
        >
          <>
            <ColumnBoardHeader
              title={listViewTitle("today", todayListView, todayItemCount)}
              titleClassName=""
              markTone="blue"
              notebookLayout
              titleExtra={
                todayListView === "active" ? (
                  <div
                    className="board-seg board-seg--blue shrink-0"
                    role="group"
                    aria-label="תצוגת משימות"
                    data-babitk-task-view-toggle="true"
                  >
                    {(
                      [
                        {
                          id: "calendar" as const,
                          label: "יומן",
                          title: "תצוגת יומן",
                          onClick: () => {
                            setShowTaskCalendar(true);
                            exitSelect();
                          },
                        },
                          {
                            id: "list" as const,
                            label: "שורות",
                            title: "תצוגת שורות",
                            onClick: () => {
                              setShowTaskCalendar(false);
                              setBoardItemView("list");
                            },
                          },
                          {
                            id: "squares" as const,
                            label: "קוביות",
                            title: "תצוגת קוביות",
                            onClick: () => {
                              setShowTaskCalendar(false);
                              setBoardItemView("squares");
                              exitSelect();
                            },
                          },
                        ] as const
                      ).map((option) => {
                        const active =
                          resolveTaskBoardView(showTaskCalendar, boardItemView) === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={option.onClick}
                            className={`board-seg-btn${active ? " board-seg--on" : ""}`}
                            title={option.title}
                            aria-label={option.title}
                            aria-pressed={active}
                            data-babitk-task-view={option.id}
                            data-babitk-calendar-toggle={
                              option.id === "calendar" ? "true" : undefined
                            }
                          >
                            {option.label}
                          </button>
                        );
                      })}
                  </div>
                ) : null
              }
              dateSort={
                <BoardDateSortButton
                  direction={todayDateSort}
                  onDirectionChange={setTodayDateSort}
                  tone="blue"
                />
              }
              search={
                <ColumnSearch
                  value={todaySearch.input}
                  onChange={todaySearch.setInput}
                  activeQuery={todaySearch.activeQuery}
                  onSearch={() => void todaySearch.search()}
                  onClear={todaySearch.clear}
                  placeholder={searchPlaceholder("today", todayListView)}
                  tone="blue"
                  loading={todaySearch.loading}
                />
              }
              toolbarExtra={selectToggleButton(
                todayListView === "archive" ? "today-archive" : "today-active",
                "blue",
              )}
              action={
                <button
                  type="button"
                  onClick={() => {
                    if (showTasksArchive) {
                      setShowTasksArchive(false);
                      exitSelect();
                    } else {
                      setShowTasksArchive(true);
                      setShowTaskCalendar(false);
                      setShowArchive(false);
                      setShowNotesArchive(false);
                      exitSelect();
                    }
                  }}
                  className={boardToolbarButtonClass("blue", showTasksArchive)}
                >
                  {showTasksArchive ? "חזור" : `ארכיון ${taskArchiveCount}`}
                </button>
              }
              toolbarLeading={
                todayListView === "active" && taskLists.enabled ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTaskListsMode(activeTaskListsCount > 0 ? "existing" : "create");
                      setShowTaskLists(true);
                    }}
                    className={boardToolbarButtonClass("blue")}
                    title="הרשימה"
                    aria-label="הרשימה"
                    data-babitk-task-lists-button="true"
                  >
                    <ListBoardIcon className="h-[13px] w-[13px]" />
                    הרשימה
                  </button>
                ) : null
              }
              toolbarOverflow={renderTagOverflow("today", "blue")}
              filters={renderBoardFilters("today")}
            />
            {showTaskCalendar && todayListView === "active" ? null : renderBulkBar(
              todayListView === "archive" ? "today-archive" : "today-active",
              todayListView === "archive" ? filteredTasksArchive : filteredTodayTasks,
              "blue",
            )}
            <ColumnDropZone
              column="today"
              active={dropTarget === "today" && dragging && todayListView === "active"}
              dragging={dragging && todayListView === "active"}
              onActivate={setDropTarget}
              onDeactivate={() => setDropTarget(null)}
              onDrop={handleColumnDrop}
              className="flex min-h-0 flex-1 flex-col"
            >
              {showTasksArchive ? (
                <MouseDragScroll>
                  <ArchivePanel
                    items={filteredTasksArchive}
                    variant="today"
                    onRestore={(item) => {
                      void (item.status === "completed"
                        ? restoreCompletedTask(item)
                        : restoreArchiveItem(item));
                    }}
                    onDelete={confirmDelete}
                    onEdit={(item, patch) => editItem(item, patch)}
                    onTagPress={openTagPicker}
                    onTogglePriority={(item) =>
                      void togglePriority(item, !isPriorityItem(item))
                    }
                    tagPickerOpenId={tagPickerItem?.id ?? null}
                    tagsOverrideForItem={(item) =>
                      tagPickerItem?.id === item.id ? tagDraft : undefined
                    }
                    userTags={userTags}
                    selecting={isSelecting("today-archive")}
                    selectedIds={selectedIds}
                    onToggleSelect={(item) => toggleSelect(item.id)}
                  />
                </MouseDragScroll>
              ) : showTaskCalendar ? (
                <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
                  <TaskMonthCalendar
                    items={calendarBoardItems}
                    focusYmd={
                      todayWideMatch
                        ? calendarSearchFocusYmd
                        : calendarChipFocusYmd(dateFilterByBoard.today)
                    }
                    searchQuery={todaySearch.activeQuery}
                    listAllMatches={todayWideMatch}
                    onSelectItem={(item) => setFocusEditItem(item)}
                    onArchive={(item) => void archiveItem(item)}
                    onDelete={confirmDelete}
                    swipeDisabled={isSelecting("today-active")}
                    dragEnabled={!selectScope}
                    onRescheduleItem={(item, occurrenceYmd, targetYmd) =>
                      void rescheduleFromCalendar(item, occurrenceYmd, targetYmd)
                    }
                  />
                </div>
              ) : (
                <MouseDragScroll>
                  <DraggableItemList
                    column="today"
                    items={filteredTodayTasks}
                    draggingId={draggingId}
                    dropSlot={dropSlot}
                    disabled={todayReorderDisabled || Boolean(selectScope)}
                    emptyMessage={
                      <p className="text-sm text-blue-400/80">
                        {boardListFiltered("today", todaySearch.activeQuery)
                          ? "אין תוצאות לסינון"
                          : dragging
                            ? "שחרר כאן להעברת משימה"
                            : "אין משימות לביצוע"}
                      </p>
                    }
                    onDragStart={() => {}}
                    onDragEnd={clearDragState}
                    onDropSlotChange={setDropSlot}
                    onDrop={(slot) => handlePlaceDrop(slot.column, slot.beforeId)}
                    renderItem={renderTodayItem}
                  />
                </MouseDragScroll>
              )}
            </ColumnDropZone>
          </>
        </NotebookBoardSection>

        <NotebookBoardSection
          tone="orange"
          active={isDesktop || mobileTab === "notes"}
          tabTitle={listViewTitle(
            "notes",
            showNotesArchive ? "archive" : "active",
            notesItemCount,
          )}
        >
          {showNotesArchive ? (
            <>
              <ColumnBoardHeader
                title={listViewTitle("notes", "archive", notesItemCount)}
                titleClassName=""
                markTone="orange"
                notebookLayout
                dateSort={
                  <BoardDateSortButton
                    direction={notesDateSort}
                    onDirectionChange={setNotesDateSort}
                    tone="orange"
                  />
                }
                search={
                  <ColumnSearch
                    value={notesSearch.input}
                    onChange={notesSearch.setInput}
                    activeQuery={notesSearch.activeQuery}
                    onSearch={() => void notesSearch.search()}
                    onClear={notesSearch.clear}
                    placeholder={searchPlaceholder("notes", "archive")}
                    tone="orange"
                    loading={notesSearch.loading}
                  />
                }
                toolbarExtra={selectToggleButton("notes-archive", "orange")}
                action={
                  <button
                    type="button"
                    onClick={() => {
                      exitSelect();
                      setShowNotesArchive(false);
                    }}
                    className={boardToolbarButtonClass("orange", true)}
                  >
                    חזור
                  </button>
                }
                toolbarOverflow={renderTagOverflow("notes", "orange")}
                filters={renderBoardFilters("notes")}
              />
              {renderBulkBar("notes-archive", filteredNotesArchive, "orange")}
              <ColumnDropZone
                column="notes"
                active={false}
                dragging={false}
                onActivate={setDropTarget}
                onDeactivate={() => setDropTarget(null)}
                onDrop={handleColumnDrop}
                className="flex min-h-0 flex-1 flex-col"
              >
                <MouseDragScroll>
                  <ArchivePanel
                    variant="notes"
                    items={filteredNotesArchive}
                    onRestore={(item) => void restoreArchiveItem(item)}
                    onDelete={confirmDelete}
                    onEdit={(item, patch) => editItem(item, patch)}
                    onTagPress={openTagPicker}
                    onTogglePriority={(item) =>
                      void togglePriority(item, !isPriorityItem(item))
                    }
                    tagPickerOpenId={tagPickerItem?.id ?? null}
                    tagsOverrideForItem={(item) =>
                      tagPickerItem?.id === item.id ? tagDraft : undefined
                    }
                    userTags={userTags}
                    selecting={isSelecting("notes-archive")}
                    selectedIds={selectedIds}
                    onToggleSelect={(item) => toggleSelect(item.id)}
                  />
                </MouseDragScroll>
              </ColumnDropZone>
            </>
          ) : (
            <>
              <ColumnBoardHeader
                title={listViewTitle("notes", "active", notesItemCount)}
                titleClassName=""
                markTone="orange"
                notebookLayout
                dateSort={
                  <BoardDateSortButton
                    direction={notesDateSort}
                    onDirectionChange={setNotesDateSort}
                    tone="orange"
                  />
                }
                search={
                  <ColumnSearch
                    value={notesSearch.input}
                    onChange={notesSearch.setInput}
                    activeQuery={notesSearch.activeQuery}
                    onSearch={() => void notesSearch.search()}
                    onClear={notesSearch.clear}
                    placeholder={searchPlaceholder("notes", "active")}
                    tone="orange"
                    loading={notesSearch.loading}
                  />
                }
                toolbarExtra={selectToggleButton("notes-active", "orange")}
                action={
                  <button
                    type="button"
                    onClick={() => {
                      setShowNotesArchive(true);
                      setShowArchive(false);
                      exitSelect();
                    }}
                    className={boardToolbarButtonClass("orange")}
                  >
                    {`ארכיון ${notesArchive.length}`}
                  </button>
                }
                toolbarOverflow={renderTagOverflow("notes", "orange")}
                filters={renderBoardFilters("notes")}
              />
              {renderBulkBar("notes-active", filteredNotes, "orange")}
              <ColumnDropZone
                column="notes"
                active={dropTarget === "notes" && dragging}
                dragging={dragging}
                onActivate={setDropTarget}
                onDeactivate={() => setDropTarget(null)}
                onDrop={handleColumnDrop}
                className="flex min-h-0 flex-1 flex-col"
              >
                <MouseDragScroll>
                  {dragging && filteredNotes.length === 0 && !boardListFiltered("notes", notesSearch.activeQuery) ? (
                    <p className="mb-2 text-sm text-orange-500">שחרר כאן להעברת הערה</p>
                  ) : null}
                  <DraggableItemList
                    column="notes"
                    items={filteredNotes}
                    draggingId={draggingId}
                    dropSlot={dropSlot}
                    disabled={notesReorderDisabled || Boolean(selectScope)}
                    emptyMessage={
                      <p className="text-sm text-orange-400/80">
                        {boardListFiltered("notes", notesSearch.activeQuery)
                          ? "אין תוצאות לסינון"
                          : "אין הערות שמורות"}
                      </p>
                    }
                    onDragStart={() => {}}
                    onDragEnd={clearDragState}
                    onDropSlotChange={setDropSlot}
                    onDrop={(slot) => handlePlaceDrop(slot.column, slot.beforeId)}
                    renderItem={renderNoteItem}
                  />
                </MouseDragScroll>
              </ColumnDropZone>
            </>
          )}
        </NotebookBoardSection>
        </div>
      </div>

      {snoozeItem && !showTaskLists ? (
        <ReminderPicker
          item={snoozeItem}
          onSelect={(item, due, recurrence) => void snoozeTask(item, due, recurrence)}
          onClear={(item) => void clearReminder(item)}
          onClose={() => setSnoozeItem(null)}
        />
      ) : null}

      <ReminderAlertModal
        alert={dueReminders.alert}
        onDismiss={() => dueReminders.dismiss()}
        onAcknowledge={() => void dueReminders.acknowledge()}
        onSnooze={(kind: AlertSnoozeKind) => {
          const itemId = dueReminders.alert?.itemId;
          void snoozeReminderAlert(itemId, kind).finally(() => dueReminders.dismiss());
        }}
        onOpen={() => {
          const itemId = dueReminders.alert?.itemId;
          if (!itemId) return;
          const found = reminderItems.find((entry) => entry.id === itemId);
          if (found) {
            const column = getItemColumn(found);
            if (column) setMobileTab(column);
            setFocusEditItem(found);
          }
        }}
        onComplete={
          dueReminders.alert?.itemId
            ? () => {
                const current = reminderItems.find(
                  (entry) => entry.id === dueReminders.alert?.itemId,
                );
                if (current?.is_actionable) {
                  void completeWithUndo(current).then(() => dueReminders.acknowledge());
                  return;
                }
                void dueReminders.acknowledge();
              }
            : undefined
        }
      />

      {focusEditItem ? (
        <ItemEditModal
          item={focusEditItem}
          onClose={() => setFocusEditItem(null)}
          onSave={async (patch) => {
            await editItem(focusEditItem, patch);
            setFocusEditItem(null);
          }}
        />
      ) : null}

      {!showTaskLists ? (
        <TagWheelPicker
          visible={Boolean(tagPickerItem)}
          itemTitle={tagPickerItem?.title ?? ""}
          selectedTags={tagDraft}
          userTags={userTags}
          onToggleTag={handleToggleTag}
          onCreateTag={handleCreateTag}
          onClose={handleCloseTagPicker}
        />
      ) : null}

      {showTaskLists && taskLists.enabled ? (
        <TaskListsModal
          mode={taskListsMode}
          boardTasks={boardTasksForLists}
          lists={taskLists.lists}
          userTags={userTags}
          availableTags={filterTags}
          loading={taskLists.loading}
          onClose={() => setShowTaskLists(false)}
          onCreate={async (filterTags, name, boardTasks) => {
            await taskLists.createFromTags(filterTags, name, boardTasks);
          }}
          onRename={taskLists.renameList}
          onRefreshTags={taskLists.refreshListTags}
          onArchive={taskLists.archiveList}
          onRestore={taskLists.restoreList}
          onDelete={taskLists.deleteList}
          onRefreshListItems={async (listId) => {
            const list = taskLists.lists.find((entry) => entry._id === listId);
            await taskLists.refreshListItems(
              listId,
              boardTasksForLists,
              list?.filterTags ?? [],
            );
          }}
          onEditItem={(item, patch) => editItem(item, patch)}
          onCompleteItem={(item) => completeWithUndo(item)}
          onUndoListItem={(item) =>
            undoTaskListItem(item, {
              restoreDeletedItem,
              restoreArchiveItem,
              restoreCompletedTask,
            })
          }
          onSnoozeItem={setSnoozeItem}
          onArchiveItem={(item) => archiveItem(item)}
          onDeleteItem={confirmDelete}
          onToggleType={(item) => toggleActionable(item)}
          onTagPress={openTagPicker}
          onSetListReminder={(listId, due, listName) =>
            void taskLists.setListReminder(listId, due, listName)
          }
          onClearListReminder={(listId) => void taskLists.clearListReminder(listId)}
          tagPickerOpenId={tagPickerItem?.id ?? null}
          snoozeItem={snoozeItem}
          onSnoozeSelect={(item, due, recurrence) => void snoozeTask(item, due, recurrence)}
          onSnoozeClear={(item) => void clearReminder(item)}
          onSnoozeClose={() => setSnoozeItem(null)}
          tagPickerItem={tagPickerItem}
          tagDraft={tagDraft}
          onToggleTag={handleToggleTag}
          onCreateTag={handleCreateTag}
          onCloseTagPicker={handleCloseTagPicker}
        />
      ) : null}

      {longPress.ghost ? (() => {
        const ghostItem = boardItemsByIdRef.current.get(longPress.ghost.itemId);
        const hoverColumn = dropTarget;
        return (
          <div
            className="pointer-events-none fixed z-[90] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm shadow-2xl"
            dir="rtl"
            data-babitk-long-press-ghost="true"
            style={{
              left: longPress.ghost.x - longPress.ghost.offsetX,
              top: longPress.ghost.y - longPress.ghost.offsetY,
              width: Math.min(longPress.ghost.width, 320),
              transform: "rotate(-2deg)",
              opacity: 0.95,
            }}
          >
            <p className="truncate font-semibold text-slate-800">{ghostItem?.title || "פריט"}</p>
            {hoverColumn ? (
              <span className="mt-1 inline-block rounded-full bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white">
                {boardMoveToastText(hoverColumn)}
              </span>
            ) : null}
          </div>
        );
      })() : null}

      {calendarUndo ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex justify-center px-3">
          <div
            className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg"
            dir="rtl"
            role="status"
            data-babitk-calendar-undo="true"
          >
            <p className="text-slate-800">
              {calendarRescheduleToastText(calendarUndo.targetYmd, calendarUndo.recurring)}:{" "}
              <strong>{calendarUndo.snapshot.title}</strong>
            </p>
            <button
              type="button"
              className="shrink-0 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
              onClick={() => void undoCalendarReschedule()}
            >
              ביטול
            </button>
          </div>
        </div>
      ) : null}

      {moveUndo ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex justify-center px-3">
          <div
            className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg"
            dir="rtl"
            role="status"
            data-babitk-move-undo="true"
          >
            <p className="text-slate-800">
              {boardMoveToastText(moveUndo.target)}: <strong>{moveUndo.snapshot.title}</strong>
            </p>
            <button
              type="button"
              className="shrink-0 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
              onClick={() => void undoBoardMove()}
            >
              ביטול
            </button>
          </div>
        </div>
      ) : null}

      {undoComplete ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex justify-center px-3">
          <div
            className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg"
            dir="rtl"
          >
            <p className="text-slate-800">
              סומן כבוצע: <strong>{undoComplete.title}</strong>
            </p>
            <button
              type="button"
              className="shrink-0 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
              onClick={() => {
                const item = undoComplete;
                setUndoComplete(null);
                void restoreCompletedTask(item);
              }}
            >
              בטל
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
