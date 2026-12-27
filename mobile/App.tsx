import "react-native-gesture-handler";
// Registers reminder notification buttons + the background action task at module scope.
import "./src/lib/reminder-notification-handler";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  I18nManager,
  AppState,
  Linking,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Rubik_500Medium } from "@expo-google-fonts/rubik/500Medium";
import { Rubik_600SemiBold } from "@expo-google-fonts/rubik/600SemiBold";
import { Rubik_700Bold } from "@expo-google-fonts/rubik/700Bold";
import { SecularOne_400Regular } from "@expo-google-fonts/secular-one";
import { Solitreo_400Regular } from "@expo-google-fonts/solitreo";
import { useFonts } from "expo-font";
import { MoveBoardSheet, SnoozeSheet } from "./src/components/ActionSheets";
import { ColumnSearchBar } from "./src/components/ColumnSearchBar";
import { ItemEditModal } from "./src/components/ItemEditModal";
import { QuickCaptureBar } from "./src/components/QuickCaptureBar";
import { SettingsScreen } from "./src/components/SettingsScreen";
import type { SignedInUserMetadata } from "./src/lib/user-display-name";
import { LoginScreen } from "./src/components/LoginScreen";
import { BoardBrushMark, MindTaskerLogo, type BoardMarkTone } from "./src/components/MindTaskerLogo";
import { TagFilterBar } from "./src/components/TagFilterBar";
import { FilterChipsRow } from "./src/components/FilterChipsRow";
import { PriorityFilterBar } from "./src/components/PriorityFilterBar";
import { TagWheelPicker } from "./src/components/TagWheelPicker";
import { TaskListsModal, type TaskListsModalMode } from "./src/components/TaskListsModal";
import { ListBoardIcon } from "./src/components/ListBoardIcon";
import { OfflineBanner } from "./src/components/OfflineBanner";
import { SourceModal } from "./src/components/SourceModal";
import { SwipeableItem } from "./src/components/SwipeableItem";
import { BoardDateSortButton } from "./src/components/BoardDateSortButton";
import { NotificationsPanel } from "./src/components/NotificationsPanel";
import { ReminderAlertModal } from "./src/components/ReminderAlertModal";
import { AppUpdateModal } from "./src/components/AppUpdateModal";
import { BoardBulkBar } from "./src/components/BoardBulkBar";
import { DateScopeFilterBar } from "./src/components/DateScopeFilterBar";
import { usePushRegistration } from "./src/hooks/usePushRegistration";
import { useReminderAlerts } from "./src/hooks/useReminderAlerts";
import { useAppUpdate } from "./src/hooks/useAppUpdate";
import { useReminderNotificationResponses } from "./src/hooks/useReminderNotificationResponses";
import { fetchItemForOpen } from "./src/lib/reminder-open-item";
import { parseWidgetLink } from "./src/widget/widget-model";
import { clearWidgetBoards, syncWidgetBoards } from "./src/widget/widget-sync";
import { useBoardSelection } from "./src/hooks/useBoardSelection";
import { AppTopBar } from "./src/components/AppTopBar";
import { TaskMonthCalendar, type TaskMonthCalendarHandle } from "./src/components/TaskMonthCalendar";
import { BoardDragProvider, BoardTabDrop, useBoardDragOptional } from "./src/components/BoardDrag";
import {
  calendarChipFocusYmd,
  firstCalendarMatchYmd,
  taskCalendarDayKey,
} from "./src/lib/task-calendar";
import { useConfirmDialog } from "./src/hooks/useConfirmDialog";
import { deleteItemConfirmMessage, deleteManyItemsConfirmMessage } from "./src/lib/confirm-copy";
import { useUserNotifications } from "./src/hooks/useUserNotifications";
import { buildMobileSwipeActions } from "./src/lib/item-swipe-actions";
import {
  itemsForBulkAction,
  type BoardBulkAction,
  type BoardSelectScope,
} from "./src/lib/board-bulk-actions";
import {
  readBoardItemView,
  readTaskCalendarPref,
  writeTaskCalendarPref,
  resolveTaskBoardView,
  toggleBoardItemView,
  writeBoardItemView,
  type BoardItemView,
} from "./src/lib/board-item-view";
import { UndoToast } from "./src/components/UndoToast";
import { PaywallModal } from "./src/components/PaywallModal";
import { useUsage } from "./src/hooks/useUsage";
import { useUserTags } from "./src/hooks/useUserTags";
import { registerPaywallHandler } from "./src/lib/api";
import { useBoardSearch } from "./src/hooks/useBoardSearch";
import { useAuth } from "./src/hooks/useAuth";
import { isDemoMode, isSupabaseConfigured } from "./src/lib/supabase";
import { BOARD_TAB_LABELS, listViewTitle, emptyListMessage, searchPlaceholder, withItemCount } from "./src/lib/item-actions";
import { boardToolbarBtn, boardToolbarBtnActive, boardToolbarText } from "./src/lib/board-toolbar";
import { applyBoardItemFilters, boardFiltersActive, isUnboundedBoardMatch, type BoardDateFilter } from "./src/lib/filter-items";
import { parseChecklist, toggleChecklistEntry } from "./src/lib/checklist";
import { isPriorityItem } from "./src/lib/item-priority";
import { mergeSearchResults } from "./src/lib/unified-search";
import { boardTasksForListSync } from "./src/lib/task-list-items";
import { useBoardFilterTags } from "./src/hooks/useBoardFilterTags";
import { useTagCascadeSync } from "./src/hooks/useTagCascadeSync";
import { applyBoardDateSort, type BoardDateSortDirection } from "./src/lib/board-date-sort";
import { isSyncEnabled } from "./src/lib/sync-client";
import { resyncAllItemsToConvex } from "./src/lib/convex-mirror";
import { useDemoHybridSync } from "./src/lib/data-backend";
import { useBoardItems } from "./src/hooks/useBoardItems";
import { mergeTaskArchiveItems, type DashboardColumn } from "./src/lib/item-columns";
import { useTaskLists } from "./src/hooks/useTaskLists";
import { BOARD_TAB_FONT, BOARD_TITLE_FONT } from "./src/lib/board-font";
import { BOARD_SQUARE_GAP_PX, BOARD_SQUARE_HALF_GAP_PX, BOARD_SQUARE_RADIUS_PX, BOARD_SQUARE_TILE_HEIGHT_PX, BOARD_CHROME_INSET_PX } from "./src/lib/board-item-layout";
import { alertSnoozeDueAt, effectiveTaskDueDate } from "./src/lib/resolve-item-reminder";
import { ErrorBoundary } from "./src/components/ErrorBoundary";
import { UserTagsProvider } from "./src/providers/UserTagsProvider";
import type { MindtaskerItem } from "./src/lib/supabase";
import { MAX_ITEM_TAGS, alignItemTagsWithDefinitions } from "./src/lib/tags";

type Tab = "inbox" | "today" | "notes";
type ListView = "active" | "archive" | "completed";

function boardSelectScope(tab: Tab, listView: ListView): BoardSelectScope {
  if (tab === "inbox") return listView === "archive" ? "inbox-archive" : "inbox-active";
  if (tab === "notes") return listView === "archive" ? "notes-archive" : "notes-active";
  if (listView === "archive") return "today-archive";
  if (listView === "completed") return "today-completed";
  return "today-active";
}

const dragBridge: {
  current: {
    openSheet: (item: MindtaskerItem) => void;
    moveToColumn: (item: MindtaskerItem, column: DashboardColumn) => unknown;
    patchItem: (item: MindtaskerItem, patch: Partial<MindtaskerItem>) => unknown;
    lookupItem: (id: string) => MindtaskerItem | undefined;
    navHover: (delta: -1 | 1) => void;
    calendarDropped: (ymd: string) => void;
  };
} = {
  current: {
    openSheet: () => {},
    moveToColumn: () => {},
    patchItem: () => {},
    lookupItem: () => undefined,
    navHover: () => {},
    calendarDropped: () => {},
  },
};

function MainApp({
  onSignOut,
  userId,
  userEmail,
  userMetadata,
}: {
  onSignOut: () => void;
  userId: string;
  userEmail?: string | null;
  userMetadata?: SignedInUserMetadata;
}) {
  return (
    <UserTagsProvider userId={userId} userEmail={userEmail ?? undefined}>
      <BoardDragProvider
        onOpenMoveSheet={(item) => dragBridge.current.openSheet(item)}
        onMoveToColumn={(item, column) => dragBridge.current.moveToColumn(item, column)}
        onPatchItem={(item, patch) => dragBridge.current.patchItem(item, patch)}
        lookupItem={(id) => dragBridge.current.lookupItem(id)}
        onNavHover={(delta) => dragBridge.current.navHover(delta)}
        onCalendarDropped={(ymd) => dragBridge.current.calendarDropped(ymd)}
      >
      <MainAppInner
        onSignOut={onSignOut}
        userId={userId}
        userEmail={userEmail}
        userMetadata={userMetadata}
      />
      </BoardDragProvider>
    </UserTagsProvider>
  );
}

function MainAppInner({
  onSignOut,
  userId,
  userEmail,
  userMetadata,
}: {
  onSignOut: () => void;
  userId: string;
  userEmail?: string | null;
  userMetadata?: SignedInUserMetadata;
}) {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>("inbox");
  const [listView, setListView] = useState<ListView>("active");
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [notificationsVisible, setNotificationsVisible] = useState(false);
  const [boardItemView, setBoardItemView] = useState<BoardItemView>("list");
  const [showTaskCalendar, setShowTaskCalendar] = useState(true);
  const [billingNotice, setBillingNotice] = useState<string | null>(null);
  const [paywallCode, setPaywallCode] = useState<"audio_quota" | "ai_parse_quota" | null>(null);
  const [showTaskLists, setShowTaskLists] = useState(false);
  const [taskListsMode, setTaskListsMode] = useState<TaskListsModalMode>("create");
  const { summary, refresh: refreshUsage } = useUsage(true);
  const { tags: userTags, addTag } = useUserTags();
  const board = useBoardItems(userId, userEmail ?? undefined, {
    inboxArchive:
      showTaskLists || (listView === "archive" && tab !== "notes"),
    notesArchive: listView === "archive" && tab === "notes",
    completed:
      showTaskLists ||
      listView === "completed" ||
      (listView === "archive" && tab === "today"),
  });
  const demoHybrid = useDemoHybridSync();
  const taskLists = useTaskLists(userId);
  useTagCascadeSync(board.convexUserId);
  const notificationsEnabled = isSupabaseConfigured && Boolean(userId);
  const notifications = useUserNotifications(userId, notificationsEnabled);
  usePushRegistration(notificationsEnabled, userId);
  const unreadNotifications = notifications.unread;
  const reminderAlerts = useReminderAlerts(
    notificationsEnabled ? userId : undefined,
    notificationsEnabled,
  );
  // «יש גרסה חדשה»: checked once a day on open / return to foreground.
  const appUpdate = useAppUpdate(true);

  const [snoozeItem, setSnoozeItem] = useState<MindtaskerItem | null>(null);
  const [moveItem, setMoveItem] = useState<MindtaskerItem | null>(null);
  const [sourceItem, setSourceItem] = useState<MindtaskerItem | null>(null);
  const [editItem, setEditItem] = useState<MindtaskerItem | null>(null);
  // Tapping a reminder notification body opens that item (warm and cold start).
  const [pendingOpenItemId, setPendingOpenItemId] = useState<string | null>(null);
  const openFetchRef = useRef<string | null>(null);
  useReminderNotificationResponses(notificationsEnabled, setPendingOpenItemId);
  useEffect(() => {
    if (!pendingOpenItemId) return;
    const found = board.items.find((item) => item.id === pendingOpenItemId) ??
      [
        ...board.inbox,
        ...board.todayTasks,
        ...board.notes,
        ...board.completedTasks,
        ...board.inboxArchive,
        ...board.notesArchive,
      ].find((item) => item.id === pendingOpenItemId);
    if (found) {
      setPendingOpenItemId(null);
      setSettingsVisible(false);
      setEditItem(found);
      return;
    }
    if (board.loading || openFetchRef.current === pendingOpenItemId) return;
    // Not on the loaded board (archived, completed, or older than the window): load it directly.
    const wanted = pendingOpenItemId;
    openFetchRef.current = wanted;
    void fetchItemForOpen(wanted)
      .then((item) => {
        if (item) {
          setSettingsVisible(false);
          setEditItem(item);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        openFetchRef.current = null;
        setPendingOpenItemId((current) => (current === wanted ? null : current));
      });
  }, [
    pendingOpenItemId,
    board.loading,
    board.items,
    board.inbox,
    board.todayTasks,
    board.notes,
    board.completedTasks,
    board.inboxArchive,
    board.notesArchive,
  ]);
  // Home-screen widget: open an item / a board / quick add from mindtasker:// links.
  const [captureFocusToken, setCaptureFocusToken] = useState(0);
  useEffect(() => {
    function handleWidgetUrl(url: string | null) {
      const link = parseWidgetLink(url);
      if (!link) return;
      if (link.kind === "item") {
        setPendingOpenItemId(link.id);
        return;
      }
      setSettingsVisible(false);
      setShowTaskLists(false);
      setListView("active");
      setTab(link.board);
      if (link.kind === "add") setCaptureFocusToken((n) => n + 1);
    }
    void Linking.getInitialURL().then(handleWidgetUrl).catch(() => undefined);
    const sub = Linking.addEventListener("url", (event) => handleWidgetUrl(event.url));
    return () => sub.remove();
  }, []);
  // Keep the widget snapshot in step with the loaded boards (debounced, best-effort).
  useEffect(() => {
    if (board.loading) return;
    const timer = setTimeout(() => {
      void syncWidgetBoards({ inbox: board.inbox, today: board.todayTasks, notes: board.notes });
    }, 1500);
    return () => clearTimeout(timer);
  }, [board.loading, board.inbox, board.todayTasks, board.notes]);
  // Repaint the home-screen widget when the app opens (first boards load) and every
  // time it returns to the foreground, even if the snapshot content is unchanged.
  const widgetBoardsRef = useRef({ loading: board.loading, inbox: board.inbox, today: board.todayTasks, notes: board.notes });
  widgetBoardsRef.current = { loading: board.loading, inbox: board.inbox, today: board.todayTasks, notes: board.notes };
  const forceWidgetRepaint = useCallback(() => {
    const current = widgetBoardsRef.current;
    if (Platform.OS !== "android" || current.loading) return;
    void syncWidgetBoards({ inbox: current.inbox, today: current.today, notes: current.notes }, { forceRepaint: true });
  }, []);
  const widgetBoardsLoaded = !board.loading;
  useEffect(() => {
    if (!widgetBoardsLoaded) return;
    forceWidgetRepaint();
  }, [widgetBoardsLoaded, forceWidgetRepaint]);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") forceWidgetRepaint();
    });
    return () => sub.remove();
  }, [forceWidgetRepaint]);
  const [tagPickerItem, setTagPickerItem] = useState<MindtaskerItem | null>(null);
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [deletedItem, setDeletedItem] = useState<MindtaskerItem | null>(null);
  const { requestConfirm, confirmDialog } = useConfirmDialog();
  const {
    ids: selectedIds,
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
  const inboxSearch = useBoardSearch("inbox");
  const todaySearch = useBoardSearch("today");
  const notesSearch = useBoardSearch("notes");
  const boardSearch =
    tab === "inbox" ? inboxSearch : tab === "today" ? todaySearch : notesSearch;
  const clearInboxSearch = inboxSearch.clear;
  const clearTodaySearch = todaySearch.clear;
  const clearNotesSearch = notesSearch.clear;
  const [tagByTab, setTagByTab] = useState<Record<Tab, string | null>>({
    inbox: null,
    today: null,
    notes: null,
  });
  const [priorityOnlyByTab, setPriorityOnlyByTab] = useState<Record<Tab, boolean>>({
    inbox: false,
    today: false,
    notes: false,
  });
  const [dateFilterByTab, setDateFilterByTab] = useState<Record<Tab, BoardDateFilter>>({
    inbox: "all",
    today: "all",
    notes: "all",
  });
  const selectedTag = tagByTab[tab];
  const priorityOnly = priorityOnlyByTab[tab];
  const dateFilter = dateFilterByTab[tab];
  const [dateSortByTab, setDateSortByTab] = useState<Record<Tab, BoardDateSortDirection>>({
    inbox: "desc",
    today: "asc",
    notes: "desc",
  });
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const filterTags = useBoardFilterTags();

  useEffect(() => {
    let cancelled = false;
    void readTaskCalendarPref().then((show) => {
      if (!cancelled) setShowTaskCalendar(show);
    });
    void readBoardItemView().then((view) => {
      if (!cancelled) setBoardItemView(view);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleBoardView = useCallback(() => {
    setBoardItemView((current) => {
      const next = toggleBoardItemView(current);
      void writeBoardItemView(next);
      return next;
    });
  }, []);

  useEffect(() => {
    setTagByTab((current) => {
      let changed = false;
      const next = { ...current };
      (Object.keys(next) as Tab[]).forEach((board) => {
        const selected = next[board];
        if (selected && !filterTags.includes(selected)) {
          next[board] = null;
          changed = true;
        }
      });
      return changed ? next : current;
    });
  }, [filterTags]);

  const boardTasksForLists = useMemo(
    () =>
      boardTasksForListSync({
        todayTasks: board.todayTasks,
        completedTasks: board.completedTasks,
        archivedTasks: board.inboxArchive,
      }),
    [board.todayTasks, board.completedTasks, board.inboxArchive],
  );

  const rawItems = useMemo(() => {
    if (listView === "archive") {
      if (tab === "notes") return board.notesArchive;
      if (tab === "today") {
        return mergeTaskArchiveItems(board.inboxArchive, board.completedTasks);
      }
      return board.inboxArchive;
    }
    if (listView === "completed") {
      return mergeTaskArchiveItems(board.inboxArchive, board.completedTasks);
    }
    if (tab === "inbox") {
      return board.inbox;
    }
    if (tab === "today") {
      return board.todayTasks;
    }
    return board.notes;
  }, [tab, listView, board]);

  const displayItems = useMemo(() => {
    const merged = mergeSearchResults(rawItems, boardSearch.activeQuery, boardSearch.semanticHits);
    const unbounded = isUnboundedBoardMatch({
      query: boardSearch.activeQuery,
      tag: selectedTag,
    });
    const filtered = applyBoardItemFilters(
      merged,
      selectedTag,
      priorityOnly,
      unbounded ? "all" : dateFilter,
    );
    return applyBoardDateSort(filtered, dateSortByTab[tab]);
  }, [
    rawItems,
    boardSearch.activeQuery,
    boardSearch.semanticHits,
    selectedTag,
    priorityOnly,
    dateFilter,
    dateSortByTab,
    tab,
  ]);

  const calendarWideMatch = isUnboundedBoardMatch({
    query: todaySearch.activeQuery,
    tag: tagByTab.today,
  });
  const calendarDateFilter: BoardDateFilter =
    calendarWideMatch ||
    dateFilterByTab.today === "today" ||
    dateFilterByTab.today === "tomorrow"
      ? "all"
      : dateFilterByTab.today;
  const calendarBoardItems = useMemo(
    () =>
      applyBoardItemFilters(
        mergeSearchResults(
          [...board.inbox, ...board.todayTasks, ...board.notes],
          todaySearch.activeQuery,
          todaySearch.semanticHits,
        ),
        tagByTab.today,
        priorityOnlyByTab.today,
        calendarDateFilter,
      ),
    [
      board.inbox,
      board.todayTasks,
      board.notes,
      todaySearch.activeQuery,
      todaySearch.semanticHits,
      tagByTab.today,
      priorityOnlyByTab.today,
      calendarDateFilter,
    ],
  );
  const calendarFocusYmd = useMemo(() => {
    if (calendarWideMatch) {
      const today = taskCalendarDayKey(new Date());
      return today ? firstCalendarMatchYmd(calendarBoardItems, today) : null;
    }
    return calendarChipFocusYmd(dateFilterByTab.today);
  }, [calendarBoardItems, calendarWideMatch, dateFilterByTab.today]);
  const showCalendarView = tab === "today" && listView === "active" && showTaskCalendar;
  const taskBoardView = resolveTaskBoardView(showTaskCalendar, boardItemView);

  const boardTone = tab === "inbox" ? "slate" : tab === "today" ? "blue" : "orange";

  useEffect(() => {
    if (!demoHybrid) return;
    void resyncAllItemsToConvex(true);
  }, [demoHybrid]);

  useEffect(() => {
    clearInboxSearch();
    clearTodaySearch();
    clearNotesSearch();
    setListView("active");
    exitSelect();
  }, [tab, clearInboxSearch, clearTodaySearch, clearNotesSearch, exitSelect]);

  const clearUndoTimer = useCallback(() => {
    if (undoTimer.current) {
      clearTimeout(undoTimer.current);
      undoTimer.current = null;
    }
  }, []);

  const scheduleUndoClear = useCallback(() => {
    clearUndoTimer();
    undoTimer.current = setTimeout(() => setDeletedItem(null), 5000);
  }, [clearUndoTimer]);

  const handleDelete = useCallback(
    (item: MindtaskerItem) => {
      void (async () => {
        const ok = await requestConfirm({
          title: "מחיקה",
          message: deleteItemConfirmMessage(item.title),
          confirmLabel: "מחק",
          cancelLabel: "ביטול",
          variant: "danger",
        });
        if (!ok) return;
        await board.deleteItem(item);
        setDeletedItem(item);
        scheduleUndoClear();
      })();
    },
    [board, requestConfirm, scheduleUndoClear],
  );

  const selectScope = boardSelectScope(tab, listView);
  const selecting = isSelecting(selectScope);

  async function handleBulkAction(action: BoardBulkAction) {
    const selected = displayItems.filter((item) => selectedIds.has(item.id));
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
        if (action === "complete") await board.completeTask(item);
        else if (action === "archive") await board.archiveItem(item);
        else if (action === "restore") {
          if (item.status === "completed") await board.restoreCompletedTask(item);
          else await board.restoreArchiveItem(item);
        } else if (action === "delete") await board.deleteItem(item);
        else if (action === "convertToNote" || action === "convertToTask") {
          await board.toggleActionable(item);
        } else if (action === "sendToBoard") await board.approveItem(item);
      }
      clearSelect();
    } finally {
      setSelectBusy(false);
    }
  }

  const handleUndo = useCallback(async () => {
    if (!deletedItem) return;
    clearUndoTimer();
    await board.restoreDeletedItem(deletedItem);
    setDeletedItem(null);
  }, [deletedItem, board, clearUndoTimer]);

  const persistTagDraft = useCallback(
    async (item: MindtaskerItem) => {
      const aligned = alignItemTagsWithDefinitions(tagDraft, userTags);
      await board.updateTags(item, aligned);
    },
    [tagDraft, userTags, board],
  );

  const openTagPicker = useCallback(
    (item: MindtaskerItem) => {
      if (tagPickerItem?.id === item.id) {
        void persistTagDraft(item).then(() => setTagPickerItem(null));
        return;
      }
      if (tagPickerItem) {
        void persistTagDraft(tagPickerItem);
      }
      setTagPickerItem(item);
      setTagDraft(alignItemTagsWithDefinitions(item.tags ?? [], userTags));
    },
    [tagPickerItem, persistTagDraft, userTags],
  );

  const handleToggleTag = useCallback((tagName: string) => {
    setTagDraft((current) => {
      if (current.includes(tagName)) {
        return current.filter((t) => t !== tagName);
      }
      if (current.length >= MAX_ITEM_TAGS) return current;
      return [...current, tagName];
    });
  }, []);

  const handleCloseTagPicker = useCallback(() => {
    if (tagPickerItem) {
      void persistTagDraft(tagPickerItem).then(() => setTagPickerItem(null));
      return;
    }
    setTagPickerItem(null);
  }, [tagPickerItem, persistTagDraft]);

  const handleCreateTag = useCallback(
    (name: string, color: string) => addTag(name, color),
    [addTag],
  );

  const columnTitle = listViewTitle(
    tab,
    listView === "completed" ? "archive" : listView,
    rawItems.length,
  );
  const boardMarkTone: BoardMarkTone =
    tab === "inbox" ? "slate" : tab === "today" ? "blue" : "orange";

  const archiveCount =
    tab === "notes"
      ? board.notesArchive.length
      : tab === "today"
        ? mergeTaskArchiveItems(board.inboxArchive, board.completedTasks).length
        : board.inboxArchive.length;

  const activeTaskListsCount = useMemo(
    () => taskLists.lists.filter((list) => list.status === "active").length,
    [taskLists.lists],
  );

  const renderAltViewControls = () => {
    const textStyle = boardToolbarText(
      tab === "inbox" ? "slate" : tab === "today" ? "blue" : "orange",
    );

    if (listView !== "active") {
      return (
        <View style={styles.tabHeaderActionsRow}>
          <TouchableOpacity
            style={[boardToolbarBtn, boardToolbarBtnActive(boardTone)]}
            onPress={() => {
              exitSelect();
              setListView("active");
            }}
          >
            <Text style={textStyle}>חזור</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[boardToolbarBtn, selecting && boardToolbarBtnActive(boardTone)]}
            onPress={() => (selecting ? exitSelect() : enterSelect(selectScope))}
          >
            <Text style={textStyle}>{selecting ? "סיום" : "בחר"}</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={styles.tabHeaderActionsRow}>
        <TouchableOpacity
          style={boardToolbarBtn}
          onPress={() => {
            exitSelect();
            setListView("archive");
          }}
        >
          <Text style={textStyle}>{`ארכיון ${archiveCount}`}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[boardToolbarBtn, selecting && boardToolbarBtnActive(boardTone)]}
          onPress={() => (selecting ? exitSelect() : enterSelect(selectScope))}
        >
          <Text style={textStyle}>{selecting ? "סיום" : "בחר"}</Text>
        </TouchableOpacity>
      </View>
    );
  };

  const clearSearch = useCallback(() => {
    boardSearch.clear();
  }, [boardSearch]);

  useEffect(() => () => clearUndoTimer(), [clearUndoTimer]);

  useEffect(() => {
    registerPaywallHandler((code) => {
      setPaywallCode(code);
      setPaywallVisible(true);
      void refreshUsage();
    });
    return () => registerPaywallHandler(null);
  }, [refreshUsage]);

  useEffect(() => {
    function handleBillingUrl(url: string | null) {
      if (!url) return;
      if (url.includes("billing=success")) {
        setBillingNotice("המנוי הופעל בהצלחה!");
        void refreshUsage();
      } else if (url.includes("billing=cancel")) {
        setBillingNotice("התשלום בוטל.");
        void refreshUsage();
      }
    }

    void Linking.getInitialURL().then(handleBillingUrl);
    const sub = Linking.addEventListener("url", (event) => handleBillingUrl(event.url));
    return () => sub.remove();
  }, [refreshUsage]);

  const goHome = useCallback(() => {
    setSettingsVisible(false);
    setPaywallVisible(false);
    setTab("inbox");
    setListView("active");
    setShowTaskLists(false);
    setTaskListsMode("create");
    setTagByTab({ inbox: null, today: null, notes: null });
    setPriorityOnlyByTab({ inbox: false, today: false, notes: false });
    setDateFilterByTab({ inbox: "all", today: "all", notes: "all" });
    clearInboxSearch();
    clearTodaySearch();
    clearNotesSearch();
    setSnoozeItem(null);
    setMoveItem(null);
    setSourceItem(null);
    setEditItem(null);
    setTagPickerItem(null);
    setTagDraft([]);
    setDeletedItem(null);
    exitSelect();
  }, [clearInboxSearch, clearTodaySearch, clearNotesSearch, exitSelect]);

  const isSquaresView = boardItemView === "squares";

  const renderBoardItem = useCallback(
    ({
      item,
      calendarCell = false,
      occurrenceYmd = null,
    }: {
      item: MindtaskerItem;
      calendarCell?: boolean;
      occurrenceYmd?: string | null;
    }) => {
      const swipe = buildMobileSwipeActions(tab, listView, item, board, () =>
        handleDelete(item),
      );
      const card = (
        <SwipeableItem
          item={item}
          userTags={userTags}
          tagsOverride={tagPickerItem?.id === item.id ? tagDraft : undefined}
          tab={tab}
          listView={listView}
          boardItemView={boardItemView}
          leftAction={swipe.leftAction}
          rightAction={swipe.rightAction}
          onEdit={() => setEditItem(item)}
          onToggleType={() => void board.toggleActionable(item)}
          onApprove={() => void board.approveItem(item)}
          onComplete={() => void board.completeTask(item)}
          showCompleteAction={listView === "active" && item.is_actionable}
          selecting={selecting}
          selected={selecting && isSelected(item.id)}
          onToggleSelect={() => toggleSelect(item.id)}
          onSnooze={() => setSnoozeItem(item)}
          onLongPressMove={
            listView === "active" ? () => setMoveItem(item) : undefined
          }
          dragEnabled={listView === "active"}
          dragCalendar={calendarCell}
          dragOccurrenceYmd={calendarCell ? occurrenceYmd : null}
          onViewSource={() =>
            setSourceItem((prev) => (prev?.id === item.id ? null : item))
          }
          onTagPress={() => openTagPicker(item)}
          tagPickerOpen={tagPickerItem?.id === item.id}
          onTogglePriority={
            listView === "active"
              ? () => void board.togglePriority(item, !isPriorityItem(item))
              : undefined
          }
          onToggleChecklist={
            listView === "active"
              ? (entryId) => {
                  const next = toggleChecklistEntry(parseChecklist(item.metadata), entryId);
                  void board.toggleChecklist(item, next);
                }
              : undefined
          }
        />
      );

      if (!isSquaresView || calendarCell) return card;

      return (
        <View style={styles.squaresCell}>
          <View style={styles.squaresCellInner}>{card}</View>
        </View>
      );
    },
    [
      board,
      boardItemView,
      handleDelete,
      isSquaresView,
      isSelected,
      listView,
      openTagPicker,
      selecting,
      tab,
      tagDraft,
      tagPickerItem?.id,
      toggleSelect,
      userTags,
    ],
  );

  const renderCalendarItem = useCallback(
    (item: MindtaskerItem, occurrenceYmd: string) =>
      renderBoardItem({ item, calendarCell: true, occurrenceYmd }),
    [renderBoardItem],
  );

  const drag = useBoardDragOptional();
  const dragActive = Boolean(drag?.dragActive);
  const calendarRef = useRef<TaskMonthCalendarHandle>(null);
  dragBridge.current = {
    openSheet: (item) => setMoveItem(item),
    moveToColumn: (item, column) => board.moveToColumn(item, column),
    patchItem: (item, patch) => board.updateItem(item, patch),
    lookupItem: (id) => board.items.find((entry) => entry.id === id),
    navHover: (delta) => calendarRef.current?.goMonth(delta),
    calendarDropped: (ymd) => calendarRef.current?.showDay(ymd),
  };

  const boardListExtraData = useMemo(
    () => ({
      boardItemView,
      listView,
      tagPickerId: tagPickerItem?.id ?? null,
      tagDraft,
      userTagCount: userTags.length,
      selecting,
      selectedCount: selectedIds.size,
      dragActiveId: drag?.activeItemId ?? null,
    }),
    [boardItemView, listView, tagDraft, tagPickerItem?.id, userTags.length, selecting, selectedIds.size, drag?.activeItemId],
  );

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]}>
      <AppTopBar
        topInset={insets.top}
        usage={
          summary
            ? {
                isPremium: summary.isPremium,
                used: summary.aiParses.used,
                allocated: summary.aiParses.allocated,
              }
            : null
        }
        onOpenPaywall={() => {
          setPaywallCode(null);
          setPaywallVisible(true);
        }}
        boardItemView={boardItemView}
        onToggleBoardView={handleToggleBoardView}
        notificationsEnabled={Boolean(notificationsEnabled)}
        unreadNotifications={unreadNotifications ?? 0}
        onOpenNotifications={() => setNotificationsVisible(true)}
        onOpenSettings={() => setSettingsVisible(true)}
        onLogoPress={goHome}
      />

      <View style={styles.captureBar}>
        {isSyncEnabled() && !board.isSyncing && !board.syncError ? (
          <View style={styles.syncHintWrap}>
            <Text style={styles.syncHint}>מחובר לסנכרון מקומי עם המחשב</Text>
          </View>
        ) : board.syncError ? (
          <View style={styles.syncHintWrap}>
            <Text style={styles.syncErrorHint}>{board.syncError}</Text>
          </View>
        ) : null}

        <QuickCaptureBar
          userId={userId}
          onAddItem={(item) => board.addCapturedItem(item)}
          onAfterCapture={() => void board.refresh()}
          focusToken={captureFocusToken}
        />

        <OfflineBanner
          isOnline={board.isOnline}
          isSyncing={board.isSyncing}
          pendingCount={board.pendingCount}
        />

        {billingNotice ? (
          <Text style={styles.billingNotice}>{billingNotice}</Text>
        ) : null}
      </View>

      <View style={styles.tabs}>
        <BoardTabDrop
          column="inbox"
          style={[styles.tab, styles.tabInbox, tab === "inbox" && styles.tabInboxActive]}
          onPress={() => setTab("inbox")}
        >
          <Text
            style={[styles.tabTextInbox, tab === "inbox" && styles.tabTextInboxActive]}
            numberOfLines={1}
          >
            {withItemCount(BOARD_TAB_LABELS.inbox, board.inbox.length)}
          </Text>
        </BoardTabDrop>
        <BoardTabDrop
          column="today"
          style={[styles.tab, styles.tabToday, tab === "today" && styles.tabTodayActive]}
          onPress={() => setTab("today")}
        >
          <Text
            style={[styles.tabTextToday, tab === "today" && styles.tabTextTodayActive]}
            numberOfLines={1}
          >
            {withItemCount(BOARD_TAB_LABELS.today, board.todayTasks.length)}
          </Text>
        </BoardTabDrop>
        <BoardTabDrop
          column="notes"
          style={[styles.tab, styles.tabNotes, tab === "notes" && styles.tabNotesActive]}
          onPress={() => setTab("notes")}
        >
          <Text
            style={[styles.tabTextNotes, tab === "notes" && styles.tabTextNotesActive]}
            numberOfLines={1}
          >
            {withItemCount(BOARD_TAB_LABELS.notes, board.notes.length)}
          </Text>
        </BoardTabDrop>
      </View>

      <View
        style={[
          styles.boardPanel,
          tab === "inbox" && styles.boardPanelSlate,
          tab === "today" && styles.boardPanelBlue,
          tab === "notes" && styles.boardPanelOrange,
        ]}
      >
      <View style={styles.tabHeaderWrap}>
        <View style={styles.tabHeaderTitleRow}>
          <View style={styles.tabHeaderListActionsSpacer} />
          <View style={styles.boardTitleBlock}>
            <Text
              style={styles.columnTitle}
              numberOfLines={1}
            >
              {columnTitle}
            </Text>
            <BoardBrushMark tone={boardMarkTone} />
          </View>
        </View>
        {tab === "today" && listView === "active" ? (
        <View style={styles.tabHeaderMetaRow}>
          {taskLists.enabled ? (
            <TouchableOpacity
              style={[boardToolbarBtn, { flexDirection: "row-reverse" }]}
              onPress={() => {
                setTaskListsMode(activeTaskListsCount > 0 ? "existing" : "create");
                setShowTaskLists(true);
              }}
              accessibilityLabel="הרשימה"
              accessibilityRole="button"
            >
              <ListBoardIcon size={13} color="#1d4ed8" />
              <Text style={boardToolbarText("blue")}>הרשימה</Text>
            </TouchableOpacity>
          ) : (
            <View />
          )}
        {tab === "today" && listView === "active" ? (
          <View
            style={styles.taskViewToggle}
            accessibilityRole="radiogroup"
            accessibilityLabel="תצוגת משימות"
          >
            {(
              [
                { id: "squares", label: "קוביות" },
                { id: "list", label: "שורות" },
                { id: "calendar", label: "יומן" },
              ] as const
            ).map((option, index) => {
              const active = taskBoardView === option.id;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[
                    styles.taskViewOption,
                    index > 0 && styles.taskViewOptionDivider,
                    active && styles.taskViewOptionActive,
                  ]}
                  onPress={() => {
                    if (option.id === "calendar") {
                      setShowTaskCalendar(true);
                      void writeTaskCalendarPref(true);
                      exitSelect();
                      return;
                    }
                    setShowTaskCalendar(false);
                    void writeTaskCalendarPref(false);
                    setBoardItemView(option.id);
                    void writeBoardItemView(option.id);
                    if (option.id === "squares") exitSelect();
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`תצוגת ${option.label}`}
                >
                  <Text
                    style={[styles.taskViewText, active && styles.taskViewTextActive]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          <View />
        )}
        </View>
        ) : null}
        <View style={styles.tabHeaderSearch}>
          <ColumnSearchBar
            value={boardSearch.input}
            onChange={boardSearch.setInput}
            activeQuery={boardSearch.activeQuery}
            onSearch={() => void boardSearch.search()}
            onClear={clearSearch}
            placeholder={searchPlaceholder(tab, listView)}
            tone={tab === "inbox" ? "slate" : tab === "today" ? "blue" : "orange"}
            loading={boardSearch.loading}
          />
        </View>
        <View style={styles.tabHeaderToolbar}>
          <View style={styles.tabHeaderActions}>{renderAltViewControls()}</View>
          <BoardDateSortButton
            direction={dateSortByTab[tab]}
            onDirectionChange={(direction) =>
              setDateSortByTab((current) => ({ ...current, [tab]: direction }))
            }
            tone={boardTone}
          />
          <TagFilterBar
            tags={filterTags}
            selected={selectedTag}
            onSelect={(tag) => setTagByTab((current) => ({ ...current, [tab]: tag }))}
            userTags={userTags}
            tone={boardTone}
          />
        </View>
      </View>

      <View
        style={[
          styles.boardFilters,
          tab === "inbox" && styles.boardChromeSlate,
          tab === "today" && styles.boardChromeBlue,
          tab === "notes" && styles.boardChromeOrange,
        ]}
      >
        <FilterChipsRow
          fadeColor={
            tab === "inbox"
              ? "rgb(248,250,252)"
              : tab === "today"
                ? "rgb(239,246,255)"
                : "rgb(255,247,237)"
          }
        >
          <DateScopeFilterBar
            value={dateFilter}
            onChange={(value) =>
              setDateFilterByTab((current) => ({ ...current, [tab]: value }))
            }
          />
          <PriorityFilterBar
            active={priorityOnly}
            onToggle={(active) =>
              setPriorityOnlyByTab((current) => ({ ...current, [tab]: active }))
            }
          />
        </FilterChipsRow>
        {selecting ? (
          <BoardBulkBar
            items={displayItems.filter((item) => selectedIds.has(item.id))}
            total={displayItems.length}
            busy={selectBusy}
            onSelectAll={() => selectAll(displayItems.map((item) => item.id))}
            onClear={clearSelect}
            onExit={exitSelect}
            onAction={(action) => void handleBulkAction(action)}
          />
        ) : null}
      </View>

      {showCalendarView ? (
        <TaskMonthCalendar
          ref={calendarRef}
          items={calendarBoardItems}
          focusYmd={calendarFocusYmd}
          searchQuery={todaySearch.activeQuery}
          listAllMatches={Boolean(tagByTab.today)}
          onSelectItem={(item) => setEditItem(item)}
          renderItem={renderCalendarItem}
        />
      ) : (
      <FlatList
        key={boardItemView}
        style={styles.boardList}
        data={displayItems}
        keyExtractor={(item) => item.id}
        numColumns={isSquaresView ? 2 : 1}
        columnWrapperStyle={isSquaresView ? styles.squaresRow : undefined}
        contentContainerStyle={[
          styles.list,
          isSquaresView ? styles.listSquares : styles.listInset,
        ]}
        extraData={boardListExtraData}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews={false}
        scrollEnabled={!dragActive}
        refreshControl={
          <RefreshControl
            refreshing={board.isSyncing}
            onRefresh={() => void board.refresh()}
            tintColor="#2563eb"
          />
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            {boardFiltersActive({
              query: boardSearch.activeQuery,
              tag: selectedTag,
              priorityOnly,
              dateFilter,
            })
              ? "אין תוצאות לסינון"
              : emptyListMessage(tab, listView === "completed" ? "archive" : listView)}
          </Text>
        }
        renderItem={renderBoardItem}
      />
      )}
      </View>

      <UndoToast item={deletedItem} onUndo={() => void handleUndo()} />
      {confirmDialog}

      <SnoozeSheet
        item={snoozeItem}
        visible={Boolean(snoozeItem) && !showTaskLists}
        onSelect={(item, iso, recurrence) => void board.snoozeTask(item, iso, recurrence)}
        onClear={(item) => void board.clearReminder(item)}
        onClose={() => setSnoozeItem(null)}
      />

      <MoveBoardSheet
        item={moveItem}
        visible={Boolean(moveItem) && !showTaskLists}
        onSelect={(item, target) => void board.moveToColumn(item, target)}
        onClose={() => setMoveItem(null)}
      />

      <ItemEditModal
        item={editItem}
        visible={Boolean(editItem)}
        onClose={() => setEditItem(null)}
        onSave={(item, input) => board.editItem(item, input)}
      />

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

      <SourceModal
        item={sourceItem}
        visible={Boolean(sourceItem)}
        onClose={() => setSourceItem(null)}
      />

      <PaywallModal
        visible={paywallVisible}
        code={paywallCode}
        summary={summary}
        onClose={() => setPaywallVisible(false)}
        onUpgraded={(returnUrl) => {
          if (returnUrl?.includes("billing=cancel")) {
            setBillingNotice("עברת לחשבון רגיל.");
          } else {
            setBillingNotice("המנוי Premium הופעל.");
          }
          void refreshUsage();
        }}
      />

      <SettingsScreen
        visible={settingsVisible}
        userId={userId}
        userEmail={userEmail}
        userMetadata={userMetadata}
        summary={summary}
        onOpenPaywall={() => {
          setPaywallCode(null);
          setPaywallVisible(true);
        }}
        onClose={() => setSettingsVisible(false)}
        onDataChanged={() => void board.refresh()}
        onUsageChanged={() => void refreshUsage()}
        onSignOut={onSignOut}
      />

      {notificationsEnabled ? (
        <NotificationsPanel
          visible={notificationsVisible}
          rows={notifications.rows}
          onClose={() => setNotificationsVisible(false)}
          onMarkRead={(id) => void notifications.markRead(id)}
          onMarkAllRead={() => void notifications.markAllRead()}
          onOpenItem={(itemId) => {
            if (!itemId) return;
            const pool = [
              ...board.inbox,
              ...board.todayTasks,
              ...board.notes,
              ...board.completedTasks,
              ...board.inboxArchive,
              ...board.notesArchive,
            ];
            const found = pool.find((item) => item.id === itemId);
            if (found) setEditItem(found);
          }}
        />
      ) : null}

      <ReminderAlertModal
        alert={reminderAlerts.alert}
        onDismiss={reminderAlerts.dismiss}
        onAcknowledge={() => {
          void reminderAlerts.acknowledge();
        }}
        onOpen={() => {
          const current = reminderAlerts.alert;
          if (!current?.itemId) return;
          const pool = [
            ...board.inbox,
            ...board.todayTasks,
            ...board.notes,
            ...board.completedTasks,
            ...board.inboxArchive,
            ...board.notesArchive,
          ];
          const found = pool.find((item) => item.id === current.itemId);
          if (found) setEditItem(found);
        }}
        onComplete={() => {
          const current = reminderAlerts.alert;
          if (!current?.itemId) {
            void reminderAlerts.acknowledge();
            return;
          }
          const pool = [
            ...board.inbox,
            ...board.todayTasks,
            ...board.notes,
          ];
          const found = pool.find((item) => item.id === current.itemId && item.is_actionable);
          if (found) {
            void board.completeTask(found).then(() => reminderAlerts.acknowledge());
            return;
          }
          void reminderAlerts.acknowledge();
        }}
        onSnooze={(kind) => {
          const current = reminderAlerts.alert;
          if (current?.itemId) {
            const pool = [...board.inbox, ...board.todayTasks, ...board.notes];
            const found = pool.find((item) => item.id === current.itemId);
            if (found) {
              const original = effectiveTaskDueDate(found) ?? found.due_date;
              void board.snoozeTask(
                found,
                alertSnoozeDueAt(kind, new Date(), "Asia/Jerusalem", original),
              ).finally(() => {
                void reminderAlerts.acknowledge();
              });
              return;
            }
          }
          void reminderAlerts.acknowledge();
        }}
      />

      {/* A reminder always goes first; the update prompt waits until it is closed. */}
      <AppUpdateModal update={reminderAlerts.alert ? null : appUpdate} />

      {taskLists.enabled ? (
        <TaskListsModal
          visible={showTaskLists}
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
          board={board}
          onEditItem={(item) => {
            setShowTaskLists(false);
            setEditItem(item);
          }}
          onSnoozeItem={setSnoozeItem}
          onTagPress={openTagPicker}
          onSetListReminder={(listId, due) => {
            const list = taskLists.lists.find((entry) => entry._id === listId);
            void taskLists.setListReminder(listId, due, list?.name);
          }}
          onClearListReminder={(listId) => void taskLists.clearListReminder(listId)}
          tagPickerOpenId={tagPickerItem?.id ?? null}
          snoozeItem={snoozeItem}
          onSnoozeSelect={(item, iso, recurrence) => board.snoozeTask(item, iso, recurrence)}
          onSnoozeClear={(item) => board.clearReminder(item)}
          onSnoozeClose={() => setSnoozeItem(null)}
          tagPickerItem={tagPickerItem}
          tagDraft={tagDraft}
          onToggleTag={handleToggleTag}
          onCreateTag={handleCreateTag}
          onCloseTagPicker={handleCloseTagPicker}
        />
      ) : null}
    </View>
  );
}

function LoginGate({
  onSignIn,
  onSignUp,
  onGoogleSignIn,
  onDemoEnter,
}: {
  onSignIn: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  onSignUp?: (
    email: string,
    password: string,
    details: { firstName: string; lastName: string; phone: string },
  ) => Promise<void>;
  onGoogleSignIn?: () => Promise<void>;
  onDemoEnter?: () => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <LoginScreen
        onSignIn={onSignIn}
        onSignUp={onSignUp}
        onGoogleSignIn={onGoogleSignIn}
        onDemoEnter={onDemoEnter}
        allowSignup={isSupabaseConfigured}
        showLocalDemoHint={!isSupabaseConfigured && isDemoMode}
      />
    </View>
  );
}

function AppRoot() {
  const {
    session,
    loading: authLoading,
    signIn,
    signUp,
    signInWithGoogle,
    signInDemoQuick,
    signOut,
  } = useAuth();
  const [fontsLoaded, fontError] = useFonts({
    Rubik_500Medium,
    Rubik_600SemiBold,
    Rubik_700Bold,
    SecularOne_400Regular,
    Solitreo: Solitreo_400Regular,
    Solitreo_400Regular,
  });

  const signedOut = !authLoading && !session;
  useEffect(() => {
    if (signedOut) void clearWidgetBoards();
  }, [signedOut]);

  if ((!fontsLoaded && !fontError) || authLoading) {
    return (
      <View style={styles.loader}>
        <MindTaskerLogo size="large" thinking />
        <Text style={styles.splashCaption}>מסדר את המחשבות…</Text>
      </View>
    );
  }

  if (!session) {
    return (
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <GestureHandlerRootView style={styles.root}>
          <LoginGate
            onSignIn={signIn}
            onSignUp={signUp}
            onGoogleSignIn={
              isSupabaseConfigured ? () => signInWithGoogle() : undefined
            }
            onDemoEnter={() => signInDemoQuick()}
          />
        </GestureHandlerRootView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <GestureHandlerRootView style={styles.root}>
        <MainApp
          onSignOut={() => {
            void clearWidgetBoards();
            void signOut();
          }}
          userId={session.user.id}
          userEmail={session.user.email}
          userMetadata={session.user.user_metadata}
        />
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

// Screens are laid out RTL by hand on an LTR root (like the web app). Keep the
// root LTR on every device locale so Hebrew phones don't mirror them again.
try {
  I18nManager.allowRTL(false);
  I18nManager.forceRTL(false);
  I18nManager.swapLeftAndRightInRTL(false);
} catch {
  /* ignore */
}

export default function App() {
  return (
    <ErrorBoundary label="root">
      <ErrorBoundary label="app">
        <AppRoot />
      </ErrorBoundary>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  loader: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#f8fafc",
    gap: 16,
  },
  splashCaption: {
    fontSize: 14,
    color: "#64748b",
  },
  container: { flex: 1, backgroundColor: "#f1f5f9" },
  captureBar: {
    flexShrink: 0,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  syncHintWrap: { width: "100%", maxWidth: 420, marginBottom: 8 },
  syncHint: {
    textAlign: "center",
    color: "#047857",
    backgroundColor: "#ecfdf5",
    padding: 8,
    borderRadius: 8,
    marginBottom: 8,
    fontSize: 12,
    fontWeight: "600",
  },
  syncErrorHint: {
    textAlign: "center",
    color: "#b91c1c",
    backgroundColor: "#fef2f2",
    padding: 8,
    borderRadius: 8,
    marginBottom: 8,
    fontSize: 12,
    fontWeight: "600",
  },
  tabs: {
    flexDirection: "row-reverse",
    flexShrink: 0,
    gap: 8,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 16,
  },
  tab: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 4,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderTopWidth: 3,
  },
  tabInbox: {
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderTopColor: "#e2e8f0",
  },
  tabInboxActive: {
    backgroundColor: "#ffffff",
    borderWidth: 2,
    borderColor: "#cbd5e1",
    borderTopWidth: 3,
    borderTopColor: "#cbd5e1",
    shadowColor: "#94a3b8",
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  tabToday: {
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderTopColor: "#3b82f6",
  },
  tabTodayActive: {
    backgroundColor: "#dbeafe",
    borderWidth: 2,
    borderColor: "#3b82f6",
    borderTopWidth: 3,
    borderTopColor: "#2563eb",
    shadowColor: "#3b82f6",
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  tabNotes: {
    backgroundColor: "#fff7ed",
    borderColor: "#fed7aa",
    borderTopColor: "#f97316",
  },
  tabNotesActive: {
    backgroundColor: "#ffedd5",
    borderWidth: 2,
    borderColor: "#f97316",
    borderTopWidth: 3,
    borderTopColor: "#ea580c",
    shadowColor: "#f97316",
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  tabTextInbox: {
    fontFamily: BOARD_TAB_FONT,
    color: "#64748b",
    fontSize: 11,
    fontWeight: "500",
    textAlign: "center",
    width: "100%",
  },
  tabTextInboxActive: { color: "#0f172a", fontWeight: "600" },
  tabTextToday: {
    fontFamily: BOARD_TAB_FONT,
    color: "#3b82f6",
    fontSize: 11,
    fontWeight: "500",
    textAlign: "center",
    width: "100%",
  },
  tabTextTodayActive: { color: "#1d4ed8", fontWeight: "600" },
  tabTextNotes: {
    fontFamily: BOARD_TAB_FONT,
    color: "#ea580c",
    fontSize: 11,
    fontWeight: "500",
    textAlign: "center",
    width: "100%",
  },
  tabTextNotesActive: { color: "#c2410c", fontWeight: "600" },
  tabHeaderWrap: {
    flexShrink: 0,
    paddingHorizontal: BOARD_CHROME_INSET_PX,
    paddingTop: 10,
    paddingBottom: 0,
  },
  boardTitleBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    maxWidth: "70%",
    flexShrink: 1,
  },
  taskViewToggle: {
    flexDirection: "row",
    height: 40,
    minHeight: 40,
    padding: 3,
    borderWidth: 1,
    borderColor: "rgba(203,213,225,0.95)",
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.86)",
    alignSelf: "flex-end",
    flexShrink: 0,
  },
  taskViewOption: {
    paddingHorizontal: 11,
    height: 34,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: 999,
    backgroundColor: "transparent",
  },
  taskViewOptionDivider: {},
  taskViewOptionActive: {
    backgroundColor: "#dbeafe",
  },
  taskViewText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1d4ed8",
  },
  taskViewTextActive: {
    color: "#1e3a8a",
  },
  tabHeaderTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    marginBottom: 4,
  },
  tabHeaderMetaRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    minHeight: 40,
    marginBottom: 2,
  },
  tabHeaderListActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  tabHeaderListActionsSpacer: {
    flexGrow: 1,
  },
  tabHeaderSearch: {
    marginTop: 8,
    width: "100%",
    minWidth: 0,
  },
  tabHeaderToolbar: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
    marginTop: 8,
    flexWrap: "nowrap",
    overflow: "visible",
    zIndex: 8,
  },
  listBoardTextBtn: {
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 8,
  },
  tabHeaderActions: {
    flexShrink: 0,
  },
  tabHeaderActionsRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  boardFilters: {
    flexShrink: 0,
    paddingHorizontal: BOARD_CHROME_INSET_PX,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#e2e8f0",
  },
  boardFilterRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  boardChromeSlate: {
    borderBottomColor: "rgba(203, 213, 225, 0.9)",
    backgroundColor: "rgba(248, 250, 252, 0.7)",
  },
  boardChromeBlue: {
    borderBottomColor: "rgba(147, 197, 253, 0.85)",
    backgroundColor: "rgba(239, 246, 255, 0.55)",
  },
  boardChromeOrange: {
    borderBottomColor: "rgba(253, 186, 116, 0.85)",
    backgroundColor: "rgba(255, 247, 237, 0.55)",
  },
  boardPanel: {
    flex: 1,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(226, 232, 240, 0.75)",
    backgroundColor: "rgba(255, 254, 251, 0.98)",
    overflow: "hidden",
    marginHorizontal: 12,
  },
  boardPanelSlate: {
    borderColor: "rgba(203, 213, 225, 0.85)",
  },
  boardPanelBlue: {
    borderColor: "rgba(147, 197, 253, 0.85)",
  },
  boardPanelOrange: {
    borderColor: "rgba(253, 186, 116, 0.85)",
  },
  boardList: { flex: 1 },
  squaresRow: {
    // Half-gap padding inside cells (not row gap) keeps width:50% exact.
    marginHorizontal: -BOARD_SQUARE_HALF_GAP_PX,
    alignItems: "stretch",
    justifyContent: "flex-start",
  },
  squaresCell: {
    width: "50%",
    maxWidth: "50%",
    flexGrow: 0,
    flexShrink: 0,
    paddingHorizontal: BOARD_SQUARE_HALF_GAP_PX,
    paddingBottom: BOARD_SQUARE_GAP_PX,
    overflow: "hidden",
  },
  squaresCellInner: {
    height: BOARD_SQUARE_TILE_HEIGHT_PX,
    overflow: "hidden",
    borderRadius: BOARD_SQUARE_RADIUS_PX,
    backgroundColor: "#ffffff",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(226, 232, 240, 0.95)",
  },
  columnTitle: {
    fontFamily: BOARD_TITLE_FONT,
    fontSize: 22,
    fontWeight: "400",
    textAlign: "right",
    flexShrink: 1,
    letterSpacing: 0,
    color: "#0f172a",
    paddingHorizontal: 0,
  },
  billingNotice: {
    textAlign: "center",
    color: "#047857",
    backgroundColor: "#ecfdf5",
    padding: 8,
    borderRadius: 8,
    marginBottom: 8,
    fontSize: 13,
  },
  list: { paddingBottom: 80, paddingHorizontal: 0, gap: 0, width: "100%" },
  listInset: {
    paddingHorizontal: BOARD_CHROME_INSET_PX,
    paddingTop: 8,
  },
  listSquares: {
    paddingHorizontal: BOARD_SQUARE_HALF_GAP_PX,
    paddingTop: BOARD_SQUARE_HALF_GAP_PX,
  },
  empty: { textAlign: "center", color: "#94a3b8", marginTop: 40, paddingHorizontal: 16, lineHeight: 20 },
  searchError: { color: "#dc2626", fontSize: 12, marginBottom: 8, textAlign: "right" },
});
