import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

interface FilterChipsRowProps {
  children: ReactNode;
  fadeColor?: string;
}

export function FilterChipsRow({ children, fadeColor = "rgb(255,254,251)" }: FilterChipsRowProps) {
  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        style={styles.scroll}
      >
        {children}
      </ScrollView>
      <View pointerEvents="none" style={styles.fade}>
        <Svg width="28" height="36">
          <Defs>
            <LinearGradient id="chipFade" x1="1" y1="0" x2="0" y2="0">
              <Stop offset="0" stopColor={fadeColor} stopOpacity="0" />
              <Stop offset="1" stopColor={fadeColor} stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect width="28" height="36" fill="url(#chipFade)" />
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "relative",
    minWidth: 0,
    width: "100%",
  },
  scroll: {
    minWidth: 0,
  },
  row: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    paddingLeft: 16,
    minHeight: 36,
  },
  fade: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 28,
    justifyContent: "center",
  },
});
