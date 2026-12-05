import { Pressable, StyleSheet, Text, View } from "react-native";
import { PriorityStar } from "./PriorityStar";

interface PriorityFilterBarProps {
  active: boolean;
  onToggle: (active: boolean) => void;
}

export function PriorityFilterBar({ active, onToggle }: PriorityFilterBarProps) {
  return (
    <Pressable
      style={[styles.chip, active && styles.chipActive]}
      onPress={() => onToggle(!active)}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel="סינון עדיפות"
    >
      <View style={styles.row}>
        <PriorityStar active={active} size={12} />
        <Text style={[styles.chipText, active && styles.chipTextActive]}>עדיפויות</Text>
      </View>
    </Pressable>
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
    borderColor: "#fdba74",
    backgroundColor: "#fff7ed",
  },
  row: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 4,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#64748b",
  },
  chipTextActive: {
    color: "#9a3412",
  },
});
