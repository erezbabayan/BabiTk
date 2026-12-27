import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useBoardDragOptional } from "./BoardDrag";
import { MOBILE_DRAG_LONG_PRESS_MS } from "../lib/mobile-drag";
import { stablePropsEqual, useStableHandlers } from "../lib/stable-props";
import { StyleSheet, Text, Vibration, View } from "react-native";
import { Gesture, GestureDetector, Swipeable, TouchableOpacity } from "react-native-gesture-handler";
import { runOnJS } from "react-native-reanimated";
import { resolveCardPress } from "../lib/card-press";
import type { MindtaskerItem } from "../lib/supabase";
import type { UserTag } from "../lib/tags";
import { ItemActionBar, type BoardTab, type ListView } from "./ItemActionBar";
import { ItemTagDots } from "./ItemTagDots";
import { SourceIndicator } from "./SourceIndicator";
import { ItemSourceChip } from "./ItemSourceChip";
import {
  buildItemDisplayFields,
  buildItemScheduleLine,
  isChecklistOverflow,
  isItemContentCollapsed,
  isTaskListStruck,
  itemCardMinHeight,
  ITEM_BODY_FONT_SIZE,
  ITEM_HEADLINE_FONT_SIZE,
  visibleChecklistEntries,
} from "../lib/item-display";
import { isPriorityItem } from "../lib/item-priority";
import { parseChecklist } from "../lib/checklist";
import { PriorityStar } from "./PriorityStar";
import type { SwipeSideAction } from "../lib/item-swipe-actions";
import type { BoardItemView } from "../lib/board-item-view";
import { BOARD_SQUARE_RADIUS_PX, ITEM_STACK_GAP_PX } from "../lib/board-item-layout";
import { SwipeActionSlot } from "./SwipeActionStrip";
import {
  boardAccentColor,
  boardAccentSide,
  BOARD_ACCENT_WIDTH_PX,
  resolveBoardAccent,
} from "../lib/board-accent";

const ACTION_WIDTH = 108;
const ACTION_WIDTH_DENSE = 64;
const ACTION_WIDTH_SQUARES = 56;
const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_SLOP = 16;

export type { SwipeSideAction };

interface SwipeableItemProps {
  item: MindtaskerItem;
  userTags?: UserTag[];
  tagsOverride?: string[];
  tab: BoardTab;
  listView: ListView;
  boardItemView?: BoardItemView;
  leftAction?: SwipeSideAction;
  rightAction?: SwipeSideAction;
  onLongPressCheck?: () => void;
  /** Long-press opens move-to-board (active items). */
  onLongPressMove?: () => void;
  onViewSource?: () => void;
  onEdit: () => void;
  onToggleType: () => void;
  onApprove: () => void;
  onComplete?: () => void;
  onSnooze: () => void;
  /** Unused by the card itself — swipe actions own archive/restore/delete. Kept optional for callers. */
  onArchive?: () => void;
  onRestore?: () => void;
  onDelete?: () => void;
  onTagPress?: () => void;
  tagPickerOpen?: boolean;
  onTogglePriority?: () => void;
  onToggleChecklist?: (id: string) => void;
  showCompleteAction?: boolean;
  showUndoAction?: boolean;
  onUndo?: () => void;
  /** Tighter card for nested list rows (task lists modal). */
  dense?: boolean;
  selecting?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  /** Board lists / calendar: long-press may lift the card into a drag (Phase 4). */
  dragEnabled?: boolean;
  /** Calendar view: the day this task is listed under. */
  dragOccurrenceYmd?: string | null;
  dragCalendar?: boolean;
}

function renderActionSlot(action: SwipeSideAction, width: number, compact = false) {
  return <SwipeActionSlot action={action} width={width} compact={compact} />;
}

function SwipeableItemComponent({
  item,
  userTags = [],
  tagsOverride,
  tab,
  listView,
  boardItemView = "list",
  leftAction,
  rightAction,
  onLongPressCheck,
  onLongPressMove,
  onViewSource,
  onEdit,
  onToggleType,
  onApprove: _onApprove,
  onComplete = () => {},
  onSnooze,
  onTagPress,
  tagPickerOpen = false,
  onTogglePriority,
  onToggleChecklist,
  showCompleteAction = false,
  showUndoAction = false,
  onUndo = () => {},
  dense = false,
  selecting = false,
  selected = false,
  onToggleSelect,
  dragEnabled = false,
  dragOccurrenceYmd = null,
  dragCalendar = false,
}: SwipeableItemProps) {
  const swipeRef = useRef<Swipeable>(null);
  const [pressed, setPressed] = useState(false);
  const longPressFiredRef = useRef(false);
  const [itemExpanded, setItemExpanded] = useState(false);

  const display = buildItemDisplayFields(item);
  const visibleTags = tagsOverride ?? display.tags;
  const scheduleLine = buildItemScheduleLine(display);
  const isSquares = !dense && boardItemView === "squares";
  const contentCollapsed = isItemContentCollapsed(display.isItemExpandable, itemExpanded);
  const showFullContent = !contentCollapsed && !isSquares;
  const headlineText = display.body ? display.headline : display.fullHeadline;
  const boardAccent = resolveBoardAccent(item, tab);
  const accentSide = boardAccentSide(boardAccent);
  const accentColor = boardAccentColor(boardAccent);
  const cardMinHeight = isSquares
    ? undefined
    : dense
      ? undefined
      : itemCardMinHeight(display, itemExpanded);
  const doneStrike = isTaskListStruck(item);
  const strikeStyle = doneStrike ? styles.textDone : undefined;
  const priority = isPriorityItem(item);
  const checklist = parseChecklist(item.metadata);
  const checklistOverflow = isChecklistOverflow(checklist.length);
  const showChecklist = checklist.length > 0 && !isSquares;
  const visibleChecklist = showChecklist
    ? visibleChecklistEntries(checklist, itemExpanded)
    : [];
  const showSubtaskCount = isSquares && display.subtaskCount > 0;
  const showExpand =
    !isSquares &&
    ((!dense && display.isItemExpandable) || (dense && checklistOverflow));
  const showBody = Boolean(display.body) && !isSquares && (!dense || itemExpanded);

  const swipeWidth = dense
    ? ACTION_WIDTH_DENSE
    : isSquares
      ? ACTION_WIDTH_SQUARES
      : ACTION_WIDTH;
  const swipeCompact = dense || isSquares;
  const longPressHandler =
    onLongPressMove ?? (!display.isNote ? onLongPressCheck : undefined);
  const longPressHandlerRef = useRef(longPressHandler);
  longPressHandlerRef.current = longPressHandler;

  useEffect(() => {
    setItemExpanded(false);
  }, [item.id]);

  const invokeLongPress = useMemo(
    () => () => {
      const handler = longPressHandlerRef.current;
      if (!handler || longPressFiredRef.current) return;
      longPressFiredRef.current = true;
      Vibration.vibrate(12);
      handler();
    },
    [],
  );

  const drag = useBoardDragOptional();
  const cardRef = useRef<View>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dragSourceRef = useRef({ item, dragOccurrenceYmd, dragCalendar });
  dragSourceRef.current = { item, dragOccurrenceYmd, dragCalendar };
  const useDragGesture =
    Boolean(drag) && dragEnabled && Boolean(onLongPressMove) && !selecting;

  const dragHandlers = useMemo(() => {
    const start = (x: number, y: number) => {
      const ctx = dragRef.current;
      if (!ctx) return;
      longPressFiredRef.current = true;
      const source = dragSourceRef.current;
      ctx.begin(
        { item: source.item, occurrenceYmd: source.dragOccurrenceYmd, calendar: source.dragCalendar },
        x,
        y,
        null,
      );
    };
    const update = (x: number, y: number) => dragRef.current?.move(x, y);
    const finish = (x: number, y: number, cancelled: boolean) =>
      dragRef.current?.end(x, y, cancelled);
    return { start, update, finish };
  }, []);

  const dragGesture = useMemo(
    () =>
      Gesture.Pan()
        .activateAfterLongPress(MOBILE_DRAG_LONG_PRESS_MS)
        .maxPointers(1)
        .enabled(useDragGesture)
        .onStart((event) => {
          runOnJS(dragHandlers.start)(event.absoluteX, event.absoluteY);
        })
        .onUpdate((event) => {
          runOnJS(dragHandlers.update)(event.absoluteX, event.absoluteY);
        })
        .onEnd((event, success) => {
          runOnJS(dragHandlers.finish)(event.absoluteX, event.absoluteY, !success);
        })
        .onFinalize((event, success) => {
          // onEnd is not called when the gesture is cancelled by the system.
          if (!success) runOnJS(dragHandlers.finish)(event.absoluteX, event.absoluteY, true);
        }),
    [useDragGesture, dragHandlers],
  );

  const longPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .minDuration(LONG_PRESS_MS)
        .maxDistance(LONG_PRESS_MOVE_SLOP)
        .enabled(Boolean(longPressHandler) && !selecting && !useDragGesture)
        .onStart(() => {
          runOnJS(invokeLongPress)();
        }),
    [longPressHandler, invokeLongPress, selecting, useDragGesture],
  );

  function handleCardPress() {
    const action = resolveCardPress({
      selecting,
      longPressFired: longPressFiredRef.current,
    });
    longPressFiredRef.current = false;
    if (action === "toggle-select") onToggleSelect?.();
    else if (action === "edit") onEdit();
  }

  function handleOpen(direction: "left" | "right") {
    if (direction === "left" && leftAction) leftAction.onTrigger();
    if (direction === "right" && rightAction) rightAction.onTrigger();
    swipeRef.current?.close();
  }

  const card = (
    <GestureDetector gesture={useDragGesture ? dragGesture : longPressGesture}>
      <View
        ref={cardRef}
        collapsable={false}
        style={[
          styles.card,
          dense ? styles.cardDense : null,
          isSquares ? styles.cardSquares : null,
          selected ? styles.cardSelected : null,
          drag && drag.activeItemId === item.id ? styles.cardDragSource : null,
          pressed && !selecting ? styles.cardPressed : null,
          cardMinHeight !== undefined ? { minHeight: cardMinHeight } : null,
        ]}
      >
        <View
          style={[
            styles.accentBar,
            accentSide === "right" ? styles.accentBarRight : styles.accentBarLeft,
            { backgroundColor: accentColor, width: BOARD_ACCENT_WIDTH_PX },
          ]}
        />

        <TouchableOpacity
          activeOpacity={0.85}
          delayPressIn={40}
          onPress={handleCardPress}
          onPressIn={() => {
            longPressFiredRef.current = false;
            setPressed(true);
          }}
          onPressOut={() => setPressed(false)}
          accessibilityRole="button"
          accessibilityHint="לחיצה פותחת עריכה"
          style={[
            styles.cardInner,
            dense || isSquares ? styles.cardInnerDense : null,
            isSquares ? styles.cardInnerSquares : null,
            accentSide === "right" ? styles.cardInnerAccentRight : styles.cardInnerAccentLeft,
          ]}
        >
          <View style={[styles.contentStack, dense && styles.contentStackDense]}>
            <View style={styles.headlineRow}>
              {selecting ? (
                <TouchableOpacity
                  onPress={() => onToggleSelect?.()}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={selected ? "בטל בחירה" : "בחר פריט"}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={[styles.selectBox, selected && styles.selectBoxOn]}
                >
                  {selected ? <Text style={styles.selectMark}>✓</Text> : null}
                </TouchableOpacity>
              ) : null}
              <Text
                style={[styles.headline, dense || isSquares ? styles.headlineDense : null, strikeStyle]}
                numberOfLines={dense || isSquares || !showFullContent ? 2 : undefined}
              >
                {headlineText}
              </Text>
              <ItemSourceChip item={item} />
            </View>

            {showBody ||
            showSubtaskCount ||
            showChecklist ||
            showExpand ? (
              <View
                style={[
                  styles.bodyBlock,
                  contentCollapsed ? styles.bodyBlockCollapsed : null,
                ]}
              >
                {showBody ? (
                  <Text
                    style={[styles.bodyPrimary, dense ? styles.bodyDense : null, strikeStyle]}
                    numberOfLines={showFullContent && !dense ? undefined : 2}
                  >
                    {display.body}
                  </Text>
                ) : null}
                {showSubtaskCount ? (
                  <Text
                    style={[
                      styles.activeLineCount,
                      dense || isSquares ? styles.activeLineCountDense : null,
                    ]}
                  >
                    {display.subtaskCount}
                  </Text>
                ) : null}
                {showChecklist
                  ? visibleChecklist.map((entry) => (
                      <TouchableOpacity
                        key={entry.id}
                        style={styles.checkRow}
                        onPress={() => onToggleChecklist?.(entry.id)}
                        disabled={!onToggleChecklist}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: entry.done }}
                      >
                        <Text style={styles.checkMark}>{entry.done ? "☑" : "☐"}</Text>
                        <Text
                          style={[
                            styles.checkText,
                            entry.done ? styles.checkTextDone : null,
                          ]}
                        >
                          {entry.text}
                        </Text>
                      </TouchableOpacity>
                    ))
                  : null}
                {showExpand ? (
                  <TouchableOpacity
                    onPress={() => setItemExpanded((value) => !value)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: itemExpanded }}
                    accessibilityLabel={itemExpanded ? "צמצם" : "הרחב"}
                  >
                    <Text style={styles.expandBtn}>{itemExpanded ? "צמצם" : "הרחב"}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {!dense && visibleTags.length > 0 ? (
              <ItemTagDots
                tags={visibleTags}
                userTags={userTags}
                singleLine={isSquares}
              />
            ) : null}
          </View>
        </TouchableOpacity>

        <View
          style={[
            styles.cardFooter,
            dense || isSquares ? styles.cardFooterDense : null,
            styles.cardFooterActionsOnly,
            isSquares ? styles.cardFooterSquares : null,
            accentSide === "right" ? styles.cardInnerAccentRight : styles.cardInnerAccentLeft,
          ]}
        >
          {dense && !isSquares && visibleTags.length > 0 ? (
            <ItemTagDots tags={visibleTags} userTags={userTags} dense />
          ) : null}
          {scheduleLine ? (
            <Text
              style={[
                styles.scheduleInFooter,
                dense || isSquares ? styles.scheduleDense : null,
              ]}
              numberOfLines={1}
            >
              {scheduleLine}
            </Text>
          ) : null}
          <View style={styles.footerBar}>
            <View style={styles.footerMeta}>
              {onTogglePriority ? (
                <TouchableOpacity
                  onPress={onTogglePriority}
                  accessibilityRole="button"
                  accessibilityLabel={priority ? "הסר עדיפות" : "סמן כעדיפות"}
                  accessibilityState={{ selected: priority }}
                  hitSlop={isSquares ? 6 : 4}
                  style={[styles.metaBtn, (dense || isSquares) && styles.metaBtnDense]}
                >
                  <PriorityStar active={priority} size={dense || isSquares ? 16 : 22} />
                </TouchableOpacity>
              ) : priority ? (
                <View
                  accessibilityLabel="עדיפות"
                  style={[styles.metaBtn, (dense || isSquares) && styles.metaBtnDense]}
                >
                  <PriorityStar active size={dense || isSquares ? 16 : 22} />
                </View>
              ) : null}
              {onViewSource ? (
                <SourceIndicator
                  item={item}
                  onPress={onViewSource}
                  iconOnly
                  dense={dense || isSquares}
                />
              ) : null}
            </View>
            <View style={styles.footerActionsOnly}>
              <ItemActionBar
                item={item}
                tab={tab}
                listView={listView}
                onToggleType={onToggleType}
                onComplete={onComplete}
                onSnooze={onSnooze}
                showUndoAction={showUndoAction && doneStrike}
                onUndo={onUndo}
                showCompleteAction={showCompleteAction && !doneStrike}
                onTagPress={onTagPress}
                tagPickerOpen={tagPickerOpen}
                dense={dense || isSquares}
                compact={isSquares}
              />
            </View>
          </View>
        </View>
      </View>
    </GestureDetector>
  );

  return (
    <View
      collapsable={false}
      style={[
        styles.swipeClip,
        dense ? styles.swipeClipDense : null,
        isSquares ? styles.swipeClipSquares : null,
      ]}
    >
      {selecting ? (
        card
      ) : (
        <Swipeable
          ref={swipeRef}
          enabled={!(drag && drag.dragActive)}
          friction={2}
          overshootLeft={false}
          overshootRight={false}
          activeOffsetX={[-20, 20]}
          failOffsetY={[-20, 20]}
          leftThreshold={swipeWidth * 0.45}
          rightThreshold={swipeWidth * 0.45}
          containerStyle={[
            styles.swipeContainer,
            isSquares ? styles.swipeContainerSquares : null,
          ]}
          childrenContainerStyle={isSquares ? styles.swipeChildrenSquares : undefined}
          renderLeftActions={
            leftAction ? () => renderActionSlot(leftAction, swipeWidth, swipeCompact) : undefined
          }
          renderRightActions={
            rightAction ? () => renderActionSlot(rightAction, swipeWidth, swipeCompact) : undefined
          }
          onSwipeableOpen={handleOpen}
        >
          {card}
        </Swipeable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  swipeClip: {
    marginBottom: 2,
    overflow: "hidden",
    borderRadius: 12,
  },
  swipeClipDense: {
    marginBottom: 1,
    borderRadius: 8,
  },
  swipeClipSquares: {
    flex: 1,
    width: "100%",
    height: "100%",
    marginBottom: 0,
    borderRadius: BOARD_SQUARE_RADIUS_PX,
    overflow: "hidden",
  },
  swipeContainer: {
    overflow: "hidden",
  },
  swipeContainerSquares: {
    flex: 1,
    width: "100%",
  },
  swipeChildrenSquares: {
    flex: 1,
    width: "100%",
  },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#e2e8f0",
    backgroundColor: "#fff",
    overflow: "hidden",
    flexDirection: "column",
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  cardPressed: {
    backgroundColor: "#eff6ff",
    borderColor: "#93c5fd",
    transform: [{ scale: 0.99 }],
  },
  cardDragSource: {
    opacity: 0.4,
  },
  cardSelected: {
    backgroundColor: "#eff6ff",
    borderColor: "#93c5fd",
  },
  selectBox: {
    marginTop: 1,
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: "#94a3b8",
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  selectBoxOn: {
    borderColor: "#2563eb",
    backgroundColor: "#2563eb",
  },
  selectMark: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 14,
  },
  cardDense: {
    borderRadius: 8,
    shadowOpacity: 0,
    elevation: 0,
  },
  cardSquares: {
    flex: 1,
    width: "100%",
    height: "100%",
    flexDirection: "column",
    elevation: 0,
    shadowOpacity: 0,
    borderRadius: BOARD_SQUARE_RADIUS_PX,
    marginBottom: 0,
    borderWidth: 0,
  },
  accentBar: {
    position: "absolute",
    top: 0,
    bottom: 0,
  },
  accentBarRight: { right: 0 },
  accentBarLeft: { left: 0 },
  cardInner: { paddingHorizontal: 8, paddingVertical: 4 },
  cardInnerDense: { paddingHorizontal: 6, paddingVertical: 2 },
  cardInnerSquares: { flexGrow: 1, flexShrink: 1 },
  cardInnerAccentRight: { paddingRight: 10 },
  cardInnerAccentLeft: { paddingLeft: 10 },
  contentStack: {
    gap: ITEM_STACK_GAP_PX,
  },
  contentStackDense: {
    gap: 4,
  },
  headlineRow: {
    flexDirection: "row-reverse",
    alignItems: "flex-start",
    gap: 6,
  },
  headline: {
    flex: 1,
    fontSize: ITEM_HEADLINE_FONT_SIZE,
    fontWeight: "600",
    color: "#0f172a",
    textAlign: "right",
    lineHeight: 17,
  },
  headlineDense: {
    fontSize: 12,
    lineHeight: 14,
  },
  textDone: {
    textDecorationLine: "line-through",
    color: "#94a3b8",
  },
  bodyBlock: { gap: ITEM_STACK_GAP_PX },
  bodyBlockCollapsed: {},
  bodyPrimary: {
    fontSize: ITEM_BODY_FONT_SIZE,
    fontWeight: "400",
    color: "#475569",
    textAlign: "right",
    lineHeight: 17,
  },
  bodyDense: {
    fontSize: 11,
    lineHeight: 14,
  },
  bodySecondary: {
    fontSize: ITEM_BODY_FONT_SIZE,
    fontWeight: "400",
    color: "#94a3b8",
    textAlign: "right",
    lineHeight: 17,
  },
  expandBtn: {
    fontSize: 10,
    fontWeight: "600",
    color: "#94a3b8",
    textAlign: "right",
  },
  activeLineCount: {
    width: "100%",
    fontSize: 10,
    fontWeight: "600",
    lineHeight: 13,
    color: "#b45309",
    textAlign: "right",
    writingDirection: "rtl",
  },
  activeLineCountDense: {
    fontSize: 9,
    lineHeight: 11,
  },
  checkRow: {
    alignSelf: "stretch",
    width: "100%",
    flexDirection: "row",
    justifyContent: "flex-start",
    alignItems: "flex-start",
    gap: 6,
  },
  checkMark: {
    marginTop: 1,
    fontSize: 14,
    lineHeight: 16,
    color: "#334155",
  },
  checkText: {
    flex: 1,
    textAlign: "right",
    writingDirection: "rtl",
    fontSize: 12,
    lineHeight: 16,
    color: "#334155",
  },
  checkTextDone: {
    color: "#94a3b8",
    textDecorationLine: "line-through",
  },
  scheduleInFooter: {
    fontSize: 10,
    lineHeight: 12,
    color: "#94a3b8",
    textAlign: "right",
    width: "100%",
    maxWidth: "100%",
  },
  scheduleDense: {
    fontSize: 9,
    lineHeight: 11,
  },
  cardFooter: {
    marginTop: "auto",
    paddingHorizontal: 8,
    paddingTop: ITEM_STACK_GAP_PX,
    paddingBottom: 3,
    width: "100%",
    overflow: "hidden",
  },
  cardFooterDense: {
    paddingHorizontal: 6,
    paddingTop: ITEM_STACK_GAP_PX,
    paddingBottom: 2,
    borderTopWidth: 0,
  },
  cardFooterSquares: {
    marginTop: "auto",
    paddingTop: ITEM_STACK_GAP_PX,
    paddingBottom: 2,
  },
  cardFooterActionsOnly: {
    flexDirection: "column",
    alignItems: "stretch",
    justifyContent: "flex-end",
    gap: ITEM_STACK_GAP_PX,
  },
  footerBar: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "nowrap",
    width: "100%",
    gap: 4,
  },
  footerMeta: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  metaBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  metaBtnDense: {
    width: 36,
    height: 36,
    borderRadius: 10,
  },
  footerActionsOnly: {
    flexShrink: 1,
    maxWidth: "100%",
    alignItems: "flex-end",
  },
});

const SWIPE_ACTION_KEYS = ["leftAction", "rightAction"] as const;

const SwipeableItemMemo = memo(
  SwipeableItemComponent,
  stablePropsEqual(SWIPE_ACTION_KEYS) as unknown as (
    prev: SwipeableItemProps,
    next: SwipeableItemProps,
  ) => boolean,
);

/**
 * App.renderBoardItem builds new inline callbacks (and swipe actions) for every row on
 * every render. Stable wrappers always call the latest callback, so the memoized card
 * re-renders only when its item or display props change.
 */
export function SwipeableItem(props: SwipeableItemProps) {
  const stable = useStableHandlers(
    props as unknown as Record<string, unknown>,
    SWIPE_ACTION_KEYS,
  );
  return <SwipeableItemMemo {...(stable as unknown as SwipeableItemProps)} />;
}
