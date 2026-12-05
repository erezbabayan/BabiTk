import { Pressable, StyleSheet, Text } from "react-native";

import type { BoardDateFilter } from "../lib/filter-items";

interface DateScopeFilterBarProps {
  value: BoardDateFilter;
  onChange: (value: BoardDateFilter) => void;
}

const CHIPS: Array<{
  id: Exclude<BoardDateFilter, "all">;
  label: string;
  accessibilityLabel: string;
}> = [
  { id: "today", label: "היום", accessibilityLabel: "סינון להיום" },
  { id: "tomorrow", label: "מחר", accessibilityLabel: "סינון למחר" },
  { id: "overdue", label: "עבר", accessibilityLabel: "סינון לתאריך שעבר" },
  { id: "undated", label: "ללא תאריך", accessibilityLabel: "סינון בלי תאריך" },
];

export function DateScopeFilterBar({ value, onChange }: DateScopeFilterBarProps) {
  return (
    <>
      {CHIPS.map((chip) => {
        const active = value === chip.id;
        return (
          <Pressable
            key={chip.id}
            style={[styles.chip, active && styles.chipActive]}
            onPress={() => onChange(active ? "all" : chip.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={chip.accessibilityLabel}
          >
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{chip.label}</Text>
          </Pressable>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(226,232,240,0.95)",
    backgroundColor: "rgba(255,255,255,0.78)",
    paddingHorizontal: 11,
    height: 32,
    minHeight: 32,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  chipActive: {
    borderColor: "#0f172a",
    backgroundColor: "#0f172a",
  },
  chipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#64748b",
  },
  chipTextActive: {
    color: "#fff",
  },
});
