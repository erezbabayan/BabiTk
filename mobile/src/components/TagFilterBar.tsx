import { useRef, useState } from "react";
import { Dimensions, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { rtlDropdownPlacement } from "../lib/dropdown-position";
import { colorForTag, formatTagLabel, type UserTag } from "../lib/tags";
import { TagChip } from "./TagChip";
import { NotebookIcon } from "./NotebookIcons";

interface TagFilterBarProps {
  tags: string[];
  selected: string | null;
  onSelect: (tag: string | null) => void;
  userTags?: UserTag[];
}

export function TagFilterBar({
  tags,
  selected,
  onSelect,
  userTags = [],
}: TagFilterBarProps) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<{ left: number; width: number } | null>(null);
  const wrapRef = useRef<View>(null);

  if (tags.length === 0) return null;

  function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    // The trigger can be ~100px wide on a phone; size the panel from the screen instead.
    wrapRef.current?.measureInWindow((x, _y, width) => {
      setPlacement(rtlDropdownPlacement(x, width, Dimensions.get("window").width));
    });
  }

  function handleTagPress(tag: string) {
    onSelect(selected === tag ? null : tag);
  }

  return (
    <View ref={wrapRef} style={styles.wrap}>
      <Pressable
        style={[styles.toggle, selected ? styles.toggleOn : null]}
        onPress={toggleOpen}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <View style={styles.toggleLeft}>
          <NotebookIcon name="filter" size={13} tone="orange" />
          <Text style={styles.toggleText} numberOfLines={1} ellipsizeMode="tail">
            {selected ? formatTagLabel(selected) : "סינון"}
          </Text>
        </View>
        <NotebookIcon name={open ? "chevronUp" : "chevronDown"} size={13} tone="muted" />
      </Pressable>

      {open ? (
        <View
          style={[
            styles.dropdown,
            placement ? { left: placement.left, right: undefined, width: placement.width } : null,
          ]}
        >
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator
            style={styles.listScroll}
            contentContainerStyle={styles.list}
          >
            <Pressable
              style={[styles.chip, selected === null && styles.chipAllActive]}
              onPress={() => onSelect(null)}
              hitSlop={6}
            >
              <Text
                style={[styles.chipText, selected === null && styles.chipTextActive]}
                numberOfLines={1}
              >
                הכל
              </Text>
            </Pressable>
            {tags.map((tag) => (
              <View key={tag} style={styles.chipCell}>
                <TagChip
                  name={tag}
                  color={colorForTag(tag, userTags)}
                  size="sm"
                  selected={selected === tag}
                  onPress={() => handleTagPress(tag)}
                />
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    minWidth: 0,
    marginBottom: 0,
    position: "relative",
    zIndex: 1,
  },
  toggle: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    overflow: "hidden",
    minHeight: 44,
    height: 44,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    backgroundColor: "#fff",
    paddingHorizontal: 8,
    gap: 6,
  },
  toggleOn: {
    borderColor: "#fdba74",
    backgroundColor: "#fff7ed",
  },
  toggleLeft: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
  },
  toggleText: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: "600",
    color: "#475569",
    textAlign: "right",
  },
  dropdown: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    marginTop: 4,
    zIndex: 120,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    backgroundColor: "#fff",
    paddingHorizontal: 8,
    paddingVertical: 8,
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 8,
  },
  listScroll: {
    maxHeight: 220,
  },
  list: {
    flexDirection: "row-reverse",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "flex-start",
    paddingBottom: 2,
  },
  chipCell: {
    flexShrink: 0,
  },
  chip: {
    flexShrink: 0,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
  },
  chipAllActive: {
    backgroundColor: "#475569",
  },
  chipText: {
    flexShrink: 0,
    fontSize: 11,
    fontWeight: "600",
    color: "#475569",
  },
  chipTextActive: {
    color: "#fff",
  },
});
