import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { SafeModal } from "./SafeModal";
import { snoozeAppUpdate, type AvailableUpdate } from "../lib/app-update-check";
import { APP_UPDATE_APK_URL, formatPublished, shortBuild } from "../lib/app-update";

interface AppUpdateModalProps {
  update: AvailableUpdate | null;
}

/** «יש גרסה חדשה». Same look as the reminder dialog (soft amber card, green main button). */
export function AppUpdateModal({ update }: AppUpdateModalProps) {
  const published = update ? formatPublished(update.publishedAt, Date.now()) : "";

  function later() {
    void snoozeAppUpdate();
  }

  function install() {
    void snoozeAppUpdate();
    void Linking.openURL(APP_UPDATE_APK_URL).catch(() => undefined);
  }

  return (
    <SafeModal visible={Boolean(update)} transparent animationType="fade" onRequestClose={later}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.eyebrow}>עדכון</Text>
            <Text style={styles.icon}>⬇️</Text>
          </View>
          <Text style={styles.title}>יש גרסה חדשה</Text>
          <Text style={styles.body}>
            «עדכן עכשיו» מוריד את הגרסה החדשה. פותחים את הקובץ ומאשרים התקנה. היא תותקן מעל
            הקיימת, והנתונים נשמרים.
          </Text>
          {update ? (
            <View style={styles.versions}>
              <Text style={styles.versionText}>מותקן: build {shortBuild(update.installedSha)}</Text>
              <Text style={styles.versionText}>
                חדש: build {shortBuild(update.sha)}
                {published ? ` · פורסם ${published}` : ""}
              </Text>
            </View>
          ) : null}
          <View style={styles.actions}>
            <Pressable style={styles.primary} onPress={install} accessibilityRole="button">
              <Text style={styles.primaryText}>עדכן עכשיו</Text>
            </Pressable>
            <Pressable style={styles.later} onPress={later} accessibilityRole="button">
              <Text style={styles.laterText}>מאוחר יותר</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </SafeModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.45)",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: "#fde68a",
  },
  header: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  eyebrow: { color: "#b45309", fontSize: 12, fontWeight: "700" },
  icon: { fontSize: 22 },
  title: { textAlign: "right", fontSize: 18, fontWeight: "800", color: "#0f172a" },
  body: {
    textAlign: "right",
    marginTop: 8,
    fontSize: 14,
    lineHeight: 20,
    color: "#475569",
  },
  versions: {
    marginTop: 12,
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 12,
    padding: 10,
    gap: 2,
  },
  versionText: { textAlign: "right", fontSize: 13, color: "#92400e" },
  actions: { marginTop: 18, gap: 8 },
  primary: {
    backgroundColor: "#059669",
    borderRadius: 12,
    paddingVertical: 14,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  later: { paddingVertical: 12, minHeight: 44, alignItems: "center", justifyContent: "center" },
  laterText: { color: "#64748b", fontSize: 15, fontWeight: "600" },
});
