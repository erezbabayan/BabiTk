import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MindtaskerItem } from "../lib/supabase";
import { isReminderActive } from "../lib/item-display";
import { NotebookIcon, type NotebookIconName, type NotebookIconTone } from "./NotebookIcons";

export type BoardTab = "inbox" | "today" | "notes";
export type ListView = "active" | "archive" | "completed";

interface ItemActionBarProps {
  item: MindtaskerItem;
  tab: BoardTab;
  listView: ListView;
  onToggleType: () => void;
  onComplete: () => void;
  onSnooze: () => void;
  showCompleteAction?: boolean;
  showUndoAction?: boolean;
  onUndo?: () => void;
  onTagPress?: () => void;
  tagPickerOpen?: boolean;
  dense?: boolean;
  /** Square tiles are ~160dp wide — icon-only 36dp + hitSlop, so four actions still fit. */
  compact?: boolean;
}

function GhostButton({
  icon,
  label,
  caption,
  onPress,
  active = false,
  reminder = false,
  compact = false,
  tone = "slate",
  done = false,
}: {
  icon: NotebookIconName;
  label: string;
  caption?: string;
  onPress: () => void;
  active?: boolean;
  reminder?: boolean;
  compact?: boolean;
  tone?: NotebookIconTone;
  done?: boolean;
}) {
  let iconTone: NotebookIconTone = tone;
  if (done) iconTone = "white";
  else if (reminder) iconTone = "danger";
  else if (active) iconTone = "slate";

  const showCaption = Boolean(caption) && !compact;

  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active || reminder }}
      hitSlop={compact ? 6 : 4}
      android_ripple={{
        color: done ? "rgba(255,255,255,0.25)" : "rgba(59,130,246,0.25)",
        borderless: true,
        radius: compact ? 22 : 26,
      }}
      style={({ pressed }) => [
        styles.ghostBtn,
        compact && styles.ghostBtnCompact,
        showCaption && styles.ghostBtnLabeled,
        active && styles.ghostBtnActive,
        reminder && styles.ghostBtnReminder,
        done && styles.ghostBtnDone,
        pressed && (done ? styles.ghostBtnDonePressed : styles.ghostBtnPressed),
      ]}
    >
      <NotebookIcon name={icon} size={compact ? 16 : 18} tone={iconTone} />
      {showCaption ? (
        <Text style={[styles.caption, done && styles.captionDone]} numberOfLines={1}>
          {caption}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * Always show the full action set on every item (tag, type, reminder, done/undo).
 * Editing opens by tapping the card itself (SwipeableItem), so there is no edit button.
 * Handlers decide what each button does; we no longer hide buttons by board/tab.
 */
export function ItemActionBar({
  item,
  onToggleType,
  onComplete,
  onSnooze,
  showCompleteAction = false,
  showUndoAction = false,
  onUndo = () => {},
  onTagPress,
  tagPickerOpen = false,
  compact = false,
}: ItemActionBarProps) {
  const isNote = !item.is_actionable;
  const reminderOn = isReminderActive(item);

  return (
    <View style={[styles.row, compact && styles.rowCompact]} collapsable={false}>
      {onTagPress ? (
        <GhostButton
          icon="tag"
          label="תיוג"
          caption="תג"
          onPress={onTagPress}
          active={tagPickerOpen}
          compact={compact}
          tone={tagPickerOpen ? "orange" : "slate"}
        />
      ) : null}
      <GhostButton
        icon="swap"
        label={isNote ? "הפוך למשימה" : "הפוך להערה"}
        caption="סוג"
        onPress={onToggleType}
        compact={compact}
      />
      <GhostButton
        icon="bell"
        label="תזכורת"
        caption="תזכורת"
        onPress={onSnooze}
        reminder={reminderOn}
        compact={compact}
      />
      {showUndoAction ? (
        <GhostButton
          icon="undo"
          label="שחזר"
          caption="שחזר"
          onPress={onUndo}
          active
          compact={compact}
        />
      ) : showCompleteAction ? (
        <GhostButton
          icon="check"
          label="בוצע"
          caption="בוצע"
          onPress={onComplete}
          done
          compact={compact}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row-reverse",
    flexWrap: "nowrap",
    gap: 6,
    flexShrink: 1,
    justifyContent: "flex-end",
    alignItems: "center",
  },
  rowCompact: {
    gap: 4,
  },
  ghostBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#e2e8f0",
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  ghostBtnCompact: {
    minWidth: 36,
    minHeight: 36,
    width: 36,
    height: 36,
    paddingHorizontal: 0,
    borderRadius: 10,
  },
  ghostBtnLabeled: {
    paddingTop: 4,
    paddingBottom: 3,
    gap: 1,
  },
  ghostBtnActive: {
    borderColor: "#94a3b8",
    backgroundColor: "#f1f5f9",
  },
  ghostBtnPressed: {
    backgroundColor: "#e2e8f0",
    transform: [{ scale: 0.96 }],
  },
  ghostBtnReminder: {
    borderColor: "#ef4444",
    borderWidth: 1.5,
    backgroundColor: "#fef2f2",
  },
  ghostBtnDone: {
    backgroundColor: "#059669",
    borderColor: "#047857",
    borderWidth: 1,
    minWidth: 52,
    paddingHorizontal: 8,
  },
  ghostBtnDonePressed: {
    backgroundColor: "#047857",
    transform: [{ scale: 0.96 }],
  },
  caption: {
    fontSize: 9,
    fontWeight: "700",
    lineHeight: 11,
    color: "#475569",
    textAlign: "center",
  },
  captionDone: {
    color: "#fff",
  },
});
