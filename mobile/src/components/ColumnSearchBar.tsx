import { useEffect, useRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

type SearchTone = "slate" | "blue" | "orange";

interface ColumnSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  activeQuery: string;
  onSearch: () => void;
  onClear: () => void;
  placeholder: string;
  tone: SearchTone;
  loading?: boolean;
  inline?: boolean;
}

const SEARCH_DEBOUNCE_MS = 300;

const TONE: Record<SearchTone, { border: string; icon: string }> = {
  slate: { border: "rgba(148, 163, 184, 0.55)", icon: "#94a3b8" },
  blue: { border: "rgba(96, 165, 250, 0.5)", icon: "#60a5fa" },
  orange: { border: "rgba(251, 146, 60, 0.5)", icon: "#fb923c" },
};

function SearchIcon({ color }: { color: string }) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Circle cx="11" cy="11" r="6.5" stroke={color} strokeWidth={2} />
      <Path d="M16 16l5 5" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function ColumnSearchBar({
  value,
  onChange,
  activeQuery,
  onSearch,
  onClear,
  placeholder,
  tone,
  loading = false,
}: ColumnSearchBarProps) {
  const isActive = activeQuery.trim().length > 0 || value.trim().length > 0;
  const colors = TONE[tone];
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  function cancelTimer() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function searchNow() {
    cancelTimer();
    onSearchRef.current();
  }

  function scheduleSearch() {
    cancelTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onSearchRef.current();
    }, SEARCH_DEBOUNCE_MS);
  }

  useEffect(() => () => cancelTimer(), []);

  function handleChange(next: string) {
    onChange(next);
    if (next.trim()) {
      scheduleSearch();
    } else {
      cancelTimer();
    }
  }

  function handleClear() {
    cancelTimer();
    onChange("");
    onClear();
  }

  return (
    <View style={styles.wrap}>
      <View style={[styles.inputShell, { borderColor: colors.border }]}>
        <View style={styles.iconSlot} pointerEvents="none">
          <SearchIcon color={colors.icon} />
        </View>
        <TextInput
          style={styles.input}
          placeholder={placeholder}
          placeholderTextColor="#94a3b8"
          value={value}
          onChangeText={handleChange}
          onSubmitEditing={() => {
            if (value.trim()) searchNow();
          }}
          returnKeyType="search"
          textAlign="right"
          accessibilityLabel={placeholder}
        />
        {loading ? <ActivityIndicator style={styles.spinner} color="#94a3b8" size="small" /> : null}
        {isActive ? (
          <Pressable
            onPress={handleClear}
            style={styles.clearBtn}
            accessibilityRole="button"
            accessibilityLabel="נקה חיפוש"
            hitSlop={8}
          >
            <Text style={styles.clearText}>×</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginBottom: 0,
    width: "100%",
    minWidth: 0,
  },
  inputShell: {
    flexDirection: "row-reverse",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: "rgba(255,254,251,0.9)",
    overflow: "hidden",
    height: 38,
    minHeight: 38,
  },
  iconSlot: {
    width: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 4,
    paddingVertical: 0,
    fontSize: 13,
    color: "#334155",
    backgroundColor: "transparent",
  },
  spinner: {
    marginHorizontal: 4,
  },
  clearBtn: {
    width: 28,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  clearText: {
    fontSize: 16,
    color: "#94a3b8",
    lineHeight: 18,
  },
});
