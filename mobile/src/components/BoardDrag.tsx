import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Pressable, StyleSheet, Text, Vibration, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import type { MindtaskerItem } from "../lib/supabase";
import type { DashboardColumn } from "../lib/item-columns";
import { getItemColumn } from "../lib/item-columns";
import { calendarItemDueIso } from "../lib/task-calendar";
import { buildManualReminderPatch } from "../lib/resolve-item-reminder";
import {
  MOBILE_DRAG_NAV_HOVER_MS,
  MOBILE_DRAG_UNDO_MS,
  boardDropPreviewText,
  boardMoveToastText,
  buildCalendarUndoPatch,
  buildMobileMoveUndoPatch,
  calendarDropPreviewText,
  calendarNavDelta,
  calendarRescheduleToastText,
  dragDistance,
  hitTestDropTargets,
  jerusalemClock,
  planCalendarReschedule,
  resolveMobileDragRelease,
  snapshotCalendarReschedule,
  snapshotMobileMove,
  type CalendarRescheduleSnapshot,
  type DragRect,
  type MobileDropTarget,
  type MobileMoveSnapshot,
} from "../lib/mobile-drag";

type TargetDescriptor =
  | { kind: "tab"; column: DashboardColumn }
  | { kind: "day"; ymd: string }
  | { kind: "nav"; nav: "prev" | "next" };

type RegisteredTarget = { descriptor: TargetDescriptor; ref: RefObject<View | null> };

export type DragSourceInfo = {
  item: MindtaskerItem;
  /** Calendar view: the day the task is listed under. */
  occurrenceYmd: string | null;
  calendar: boolean;
};

type Hover =
  | { kind: "tab"; column: DashboardColumn }
  | { kind: "day"; ymd: string }
  | { kind: "nav"; nav: "prev" | "next" }
  | null;

interface DragContextValue {
  dragActive: boolean;
  activeItemId: string | null;
  hover: Hover;
  sourceColumn: DashboardColumn | null;
  registerTarget: (key: string, descriptor: TargetDescriptor, ref: RefObject<View | null>) => () => void;
  begin: (source: DragSourceInfo, x: number, y: number, rect: DragRect | null) => void;
  move: (x: number, y: number) => void;
  end: (x: number, y: number, cancelled: boolean) => void;
  ghostX: ReturnType<typeof useSharedValue<number>>;
  ghostY: ReturnType<typeof useSharedValue<number>>;
}

const DragContext = createContext<DragContextValue | null>(null);

export function useBoardDragOptional(): DragContextValue | null {
  return useContext(DragContext);
}

interface ProviderProps {
  children: ReactNode;
  onOpenMoveSheet: (item: MindtaskerItem) => void;
  onMoveToColumn: (item: MindtaskerItem, column: DashboardColumn) => Promise<unknown> | unknown;
  onPatchItem: (item: MindtaskerItem, patch: Partial<MindtaskerItem>) => Promise<unknown> | unknown;
  onCalendarDropped?: (targetYmd: string) => void;
  onNavHover?: (delta: -1 | 1) => void;
  lookupItem: (id: string) => MindtaskerItem | undefined;
}

type UndoState =
  | { kind: "board"; snapshot: MobileMoveSnapshot; column: DashboardColumn }
  | { kind: "calendar"; snapshot: CalendarRescheduleSnapshot; targetYmd: string; recurring: boolean };

function measure(ref: RefObject<View | null>): Promise<DragRect | null> {
  return new Promise((resolve) => {
    const node = ref.current;
    if (!node || typeof node.measureInWindow !== "function") {
      resolve(null);
      return;
    }
    try {
      node.measureInWindow((x, y, width, height) => {
        resolve(Number.isFinite(x) && Number.isFinite(y) ? { x, y, width, height } : null);
      });
    } catch {
      resolve(null);
    }
  });
}

export function measureViewInWindow(ref: RefObject<View | null>): Promise<DragRect | null> {
  return measure(ref);
}

export function BoardDragProvider({
  children,
  onOpenMoveSheet,
  onMoveToColumn,
  onPatchItem,
  onCalendarDropped,
  onNavHover,
  lookupItem,
}: ProviderProps) {
  const insets = useSafeAreaInsets();
  const targetsRef = useRef(new Map<string, RegisteredTarget>());
  const measuredRef = useRef<MobileDropTarget[]>([]);
  const sourceRef = useRef<DragSourceInfo | null>(null);
  const startRef = useRef({ x: 0, y: 0 });
  const maxDispRef = useRef(0);
  const activeRef = useRef(false);
  const hoverRef = useRef<Hover>(null);
  const navHoverRef = useRef<{ nav: "prev" | "next"; timer: ReturnType<typeof setTimeout> } | null>(null);
  const ghostOffset = useRef({ x: 24, y: 24 });

  const [dragActive, setDragActive] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ title: string; clock: string | null; calendar: boolean } | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [sourceColumn, setSourceColumn] = useState<DashboardColumn | null>(null);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const undoRef = useRef(undo);
  undoRef.current = undo;

  const ghostX = useSharedValue(0);
  const ghostY = useSharedValue(0);

  const callbacks = useRef({ onOpenMoveSheet, onMoveToColumn, onPatchItem, onCalendarDropped, onNavHover, lookupItem });
  callbacks.current = { onOpenMoveSheet, onMoveToColumn, onPatchItem, onCalendarDropped, onNavHover, lookupItem };

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), MOBILE_DRAG_UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  const registerTarget = useCallback(
    (key: string, descriptor: TargetDescriptor, ref: RefObject<View | null>) => {
      targetsRef.current.set(key, { descriptor, ref });
      return () => {
        const current = targetsRef.current.get(key);
        if (current && current.ref === ref) targetsRef.current.delete(key);
      };
    },
    [],
  );

  const remeasure = useCallback(async () => {
    const entries = [...targetsRef.current.values()];
    const rects = await Promise.all(entries.map((entry) => measure(entry.ref)));
    const next: MobileDropTarget[] = [];
    entries.forEach((entry, index) => {
      const rect = rects[index];
      if (!rect) return;
      next.push({ ...entry.descriptor, rect } as MobileDropTarget);
    });
    if (activeRef.current) measuredRef.current = next;
  }, []);

  const clearNavHover = useCallback(() => {
    if (navHoverRef.current) clearTimeout(navHoverRef.current.timer);
    navHoverRef.current = null;
  }, []);

  const scheduleNavHover = useCallback(
    (nav: "prev" | "next") => {
      const fire = () => {
        if (!activeRef.current || navHoverRef.current?.nav !== nav) return;
        callbacks.current.onNavHover?.(calendarNavDelta(nav));
        // New month renders new day cells; measure them after layout.
        setTimeout(() => void remeasure(), 120);
        navHoverRef.current = { nav, timer: setTimeout(fire, MOBILE_DRAG_NAV_HOVER_MS) };
      };
      navHoverRef.current = { nav, timer: setTimeout(fire, MOBILE_DRAG_NAV_HOVER_MS) };
    },
    [remeasure],
  );

  const updateHover = useCallback(
    (x: number, y: number) => {
      const hit = hitTestDropTargets(x, y, measuredRef.current);
      const next: Hover = hit
        ? hit.kind === "tab"
          ? { kind: "tab", column: hit.column }
          : hit.kind === "day"
            ? { kind: "day", ymd: hit.ymd }
            : { kind: "nav", nav: hit.nav }
        : null;
      const prev = hoverRef.current;
      const same = JSON.stringify(prev) === JSON.stringify(next);
      if (same) return;
      hoverRef.current = next;
      setHover(next);
      clearNavHover();
      if (next?.kind === "nav" && sourceRef.current?.calendar) scheduleNavHover(next.nav);
    },
    [clearNavHover, scheduleNavHover],
  );

  const begin = useCallback(
    (source: DragSourceInfo, x: number, y: number, rect: DragRect | null) => {
      sourceRef.current = source;
      startRef.current = { x, y };
      maxDispRef.current = 0;
      activeRef.current = true;
      hoverRef.current = null;
      ghostOffset.current = rect
        ? { x: Math.min(Math.max(x - rect.x, 0), 80), y: Math.min(Math.max(y - rect.y, 0), 40) }
        : { x: 24, y: 24 };
      ghostX.value = x - ghostOffset.current.x;
      ghostY.value = y - ghostOffset.current.y;
      try {
        Vibration.vibrate(12);
      } catch {
        // ignore
      }
      const due = calendarItemDueIso(source.item);
      setGhost({
        title: source.item.title.trim() || "פריט",
        clock: due ? jerusalemClock(due) : null,
        calendar: source.calendar,
      });
      setSourceColumn(getItemColumn(source.item));
      setHover(null);
      setActiveItemId(source.item.id);
      setDragActive(true);
      measuredRef.current = [];
      void remeasure().then(() => {
        if (activeRef.current) updateHover(startRef.current.x, startRef.current.y);
      });
    },
    [ghostX, ghostY, remeasure, updateHover],
  );

  const move = useCallback(
    (x: number, y: number) => {
      if (!activeRef.current) return;
      const d = dragDistance(startRef.current.x, startRef.current.y, x, y);
      if (d > maxDispRef.current) maxDispRef.current = d;
      ghostX.value = x - ghostOffset.current.x;
      ghostY.value = y - ghostOffset.current.y;
      updateHover(x, y);
    },
    [ghostX, ghostY, updateHover],
  );

  const finish = useCallback(() => {
    activeRef.current = false;
    sourceRef.current = null;
    hoverRef.current = null;
    clearNavHover();
    setDragActive(false);
    setActiveItemId(null);
    setGhost(null);
    setHover(null);
    setSourceColumn(null);
  }, [clearNavHover]);

  const end = useCallback(
    (x: number, y: number, cancelled: boolean) => {
      const source = sourceRef.current;
      if (!activeRef.current || !source) {
        finish();
        return;
      }
      const d = dragDistance(startRef.current.x, startRef.current.y, x, y);
      const maxDisplacement = Math.max(maxDispRef.current, cancelled ? 0 : d);
      const hit = cancelled ? null : hitTestDropTargets(x, y, measuredRef.current);
      const decision = resolveMobileDragRelease({
        cancelled,
        maxDisplacement,
        hit,
        sourceColumn: getItemColumn(source.item),
        calendarDrag: source.calendar,
      });
      finish();
      const item = callbacks.current.lookupItem(source.item.id) ?? source.item;
      if (decision.kind === "sheet") {
        callbacks.current.onOpenMoveSheet(item);
        return;
      }
      if (decision.kind === "move-board") {
        const snapshot = snapshotMobileMove(item);
        void Promise.resolve(callbacks.current.onMoveToColumn(item, decision.column))
          .then(() => setUndo({ kind: "board", snapshot, column: decision.column }))
          .catch(() => {});
        return;
      }
      if (decision.kind === "reschedule") {
        const occurrence = source.occurrenceYmd;
        if (!occurrence) return;
        const plan = planCalendarReschedule(item, occurrence, decision.ymd);
        if (plan.kind !== "move") return;
        const snapshot = snapshotCalendarReschedule(item);
        Promise.resolve()
          .then(() => {
            const reminder = buildManualReminderPatch(item, plan.dueIso);
            return callbacks.current.onPatchItem(item, {
              ...reminder,
              last_interacted_at: new Date().toISOString(),
            });
          })
          .then(() => {
            setUndo({ kind: "calendar", snapshot, targetYmd: plan.targetYmd, recurring: plan.recurring });
            callbacks.current.onCalendarDropped?.(plan.targetYmd);
          })
          .catch(() => {});
      }
    },
    [finish],
  );

  const undoLast = useCallback(() => {
    const pending = undoRef.current;
    if (!pending) return;
    setUndo(null);
    const id = pending.snapshot.id;
    const item = callbacks.current.lookupItem(id) ?? ({ id } as MindtaskerItem);
    const patch =
      pending.kind === "board"
        ? buildMobileMoveUndoPatch(pending.snapshot)
        : buildCalendarUndoPatch(pending.snapshot);
    void Promise.resolve(callbacks.current.onPatchItem(item, patch)).catch(() => {});
  }, []);

  const value = useMemo<DragContextValue>(
    () => ({
      dragActive,
      activeItemId,
      hover,
      sourceColumn,
      registerTarget,
      begin,
      move,
      end,
      ghostX,
      ghostY,
    }),
    [dragActive, activeItemId, hover, sourceColumn, registerTarget, begin, move, end, ghostX, ghostY],
  );

  const ghostStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: ghostX.value }, { translateY: ghostY.value }],
  }));

  let badge: string | null = null;
  if (hover?.kind === "tab") badge = boardDropPreviewText(hover.column);
  else if (hover?.kind === "day" && ghost?.calendar) badge = calendarDropPreviewText(hover.ymd, ghost.clock);
  else if (hover?.kind === "nav") badge = hover.nav === "prev" ? "חודש קודם…" : "חודש הבא…";

  const undoText = undo
    ? undo.kind === "board"
      ? boardMoveToastText(undo.column)
      : calendarRescheduleToastText(undo.targetYmd, undo.recurring)
    : "";

  return (
    <DragContext.Provider value={value}>
      {children}
      {ghost ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.View style={[styles.ghost, ghostStyle]}>
            <Text style={styles.ghostTitle} numberOfLines={1}>
              {ghost.title}
            </Text>
            {badge ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{badge}</Text>
              </View>
            ) : null}
          </Animated.View>
        </View>
      ) : null}
      {undo ? (
        <View style={[styles.toastWrap, { bottom: 24 + insets.bottom }]} pointerEvents="box-none">
          <View style={styles.toast}>
            <Text style={styles.toastText} numberOfLines={1}>
              {undoText}: {undo.snapshot.title}
            </Text>
            <Pressable onPress={undoLast} hitSlop={10} style={styles.undoBtn} accessibilityRole="button">
              <Text style={styles.undoText}>ביטול</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </DragContext.Provider>
  );
}

/** Register a view as a drop target while mounted. */
export function useDropTarget(key: string, descriptor: TargetDescriptor) {
  const ctx = useContext(DragContext);
  const ref = useRef<View | null>(null);
  const register = ctx?.registerTarget;
  const descKey = JSON.stringify(descriptor);
  useEffect(() => {
    if (!register) return;
    return register(key, descriptor, ref);
    // descriptor identity is captured by descKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, key, descKey]);
  return ref;
}

const styles = StyleSheet.create({
  ghost: {
    position: "absolute",
    left: 0,
    top: 0,
    maxWidth: 280,
    minWidth: 140,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    elevation: 12,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    opacity: 0.96,
  },
  ghostTitle: { fontSize: 14, fontWeight: "700", color: "#1e293b", textAlign: "right" },
  badge: {
    alignSelf: "flex-end",
    marginTop: 6,
    backgroundColor: "#16a34a",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: { color: "#ffffff", fontSize: 12, fontWeight: "700" },
  toastWrap: { position: "absolute", left: 16, right: 16 },
  toast: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#1e293b",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    elevation: 8,
  },
  toastText: { flex: 1, color: "#f8fafc", fontSize: 14, marginLeft: 12, textAlign: "right" },
  undoBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  undoText: { color: "#38bdf8", fontWeight: "700", fontSize: 14 },
});

import { TouchableOpacity, type StyleProp, type ViewStyle } from "react-native";

export function BoardTabDrop({
  column,
  style,
  onPress,
  children,
}: {
  column: DashboardColumn;
  style: StyleProp<ViewStyle>;
  onPress: () => void;
  children: ReactNode;
}) {
  const ref = useDropTarget("tab:" + column, { kind: "tab", column });
  const ctx = useContext(DragContext);
  const active = Boolean(ctx?.dragActive);
  const candidate = active && ctx?.sourceColumn !== column;
  const hovered = candidate && ctx?.hover?.kind === "tab" && ctx.hover.column === column;
  return (
    <TouchableOpacity
      ref={ref}
      style={[style, candidate ? tabDropStyles.candidate : null, hovered ? tabDropStyles.hover : null]}
      onPress={onPress}
    >
      {children}
    </TouchableOpacity>
  );
}

const tabDropStyles = StyleSheet.create({
  candidate: { borderWidth: 2, borderStyle: "dashed", borderColor: "#16a34a" },
  hover: {
    borderStyle: "solid",
    borderWidth: 3,
    borderColor: "#15803d",
    backgroundColor: "#dcfce7",
    transform: [{ scale: 1.04 }],
  },
});
