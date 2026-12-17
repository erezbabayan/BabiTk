import { useEffect, useState } from "react";

import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeModal } from "./SafeModal";


import {

  getGoogleCalendarConnectUrl,

  getGoogleCalendarStatus,
  disconnectGoogleCalendar,

  getProfile,

  setSubscriptionTier,

  type UsageSummary,

  type UserProfile,

} from "../lib/api";

import babisnapLogo from "../../assets/babisnap-logo.webp";
import { BabiSnapSettings } from "./BabiSnapSettings";
import { INSTALLED_BUILD_SHA, runManualUpdateCheck } from "../lib/app-update-check";
import {
  APP_UPDATE_MSG_CHECKING,
  APP_UPDATE_MSG_FAILED,
  APP_UPDATE_MSG_UP_TO_DATE,
  shortBuild,
} from "../lib/app-update";
import { PhoneLinkScreen } from "./PhoneLinkScreen";

import { ChannelSettingsModal } from "./ChannelSettingsModal";

import { TagSettingsScreen } from "./TagSettingsScreen";
import { TrashScreen } from "./TrashScreen";
import { BoardSettingsScreen } from "./BoardSettingsScreen";
import { ChangePasswordSection } from "./ChangePasswordSection";
import { AccountDataSection } from "./AccountDataSection";
import { TestDataScreen } from "./TestDataScreen";
import { NotebookIcon, type NotebookIconName } from "./NotebookIcons";

import { isDemoMode } from "../lib/supabase";
import {
  loadHebrewCalendarEnabled,
  setHebrewCalendarEnabled,
} from "../lib/hebrew-calendar-pref";
import {
  resolveSignedInDisplayName,
  signedInEmailDetail,
  type SignedInUserMetadata,
} from "../lib/user-display-name";


function SettingsMenuRow({
  icon,
  logo,
  label,
  detail,
  onPress,
  disabled,
  accessibilityLabel,
}: {
  icon?: NotebookIconName;
  logo?: number;
  label: string;
  detail?: string | null;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <View style={styles.rowInner}>
        {logo != null ? (
          <Image source={logo} style={styles.rowLogo} accessibilityIgnoresInvertColors />
        ) : icon ? (
          <NotebookIcon name={icon} size={16} tone="slate" />
        ) : null}
        {detail ? (
          <View style={styles.rowCopy}>
            <Text style={styles.rowText} numberOfLines={2}>
              {label}
            </Text>
            <Text style={styles.rowDetail} numberOfLines={1}>
              {detail}
            </Text>
          </View>
        ) : (
          <Text style={styles.rowText}>{label}</Text>
        )}
      </View>
    </Pressable>
  );
}



interface SettingsScreenProps {

  visible: boolean;

  userId?: string;

  userEmail?: string | null;

  userMetadata?: SignedInUserMetadata;

  summary: UsageSummary | null;

  onOpenPaywall: () => void;

  onClose: () => void;

  onDataChanged?: () => void;

  onUsageChanged?: () => void;

  onSignOut?: () => void;

}



export function SettingsScreen({

  visible,

  userId,

  userEmail,

  userMetadata,

  summary,

  onClose,

  onDataChanged,

  onUsageChanged,

  onSignOut,

}: SettingsScreenProps) {

  const [calendarLinked, setCalendarLinked] = useState(false);

  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [profileLoading, setProfileLoading] = useState(false);

  const [tagsVisible, setTagsVisible] = useState(false);

  const [phoneVisible, setPhoneVisible] = useState(false);

  const [voiceVisible, setVoiceVisible] = useState(false);
  const [babisnapVisible, setBabisnapVisible] = useState(false);

  const [notebookVisible, setNotebookVisible] = useState(false);

  const [textVisible, setTextVisible] = useState(false);

  const [userVisible, setUserVisible] = useState(false);

  const [premiumVisible, setPremiumVisible] = useState(false);
  const [tierBusy, setTierBusy] = useState<"free" | "premium" | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);
  const [trashVisible, setTrashVisible] = useState(false);
  const [boardsVisible, setBoardsVisible] = useState(false);
  const [testDataVisible, setTestDataVisible] = useState(false);
  const [hebrewOn, setHebrewOn] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const displayName = resolveSignedInDisplayName({
    email: userEmail,
    user_metadata: userMetadata,
  });
  const accountEmail = signedInEmailDetail(displayName, userEmail);
  const profileEmail = profile ? signedInEmailDetail(displayName, profile.email) : null;

  useEffect(() => {

    if (!visible) return;

    void getGoogleCalendarStatus()

      .then(setCalendarLinked)

      .catch(() => setCalendarLinked(false));

  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    void loadHebrewCalendarEnabled().then(setHebrewOn);
  }, [visible]);



  useEffect(() => {

    if (!userVisible) return;

    setProfileLoading(true);

    void getProfile()

      .then(setProfile)

      .catch(() => setProfile(null))

      .finally(() => setProfileLoading(false));

  }, [userVisible]);



  async function connectCalendar() {
    if (calendarLinked) {
      try {
        await disconnectGoogleCalendar();
        setCalendarLinked(false);
      } catch {
        setCalendarLinked(false);
      }
      return;
    }

    const url = await getGoogleCalendarConnectUrl();

    if (url.startsWith("#")) {

      setCalendarLinked(true);

      return;

    }

    await Linking.openURL(url);

  }




  async function checkForUpdates() {
    if (updateChecking) return;
    setUpdateChecking(true);
    setUpdateMsg(APP_UPDATE_MSG_CHECKING);
    const result = await runManualUpdateCheck();
    setUpdateChecking(false);
    // A newer build opens the «יש גרסה חדשה» dialog by itself.
    setUpdateMsg(
      result.status === "latest"
        ? APP_UPDATE_MSG_UP_TO_DATE
        : result.status === "update"
          ? null
          : APP_UPDATE_MSG_FAILED,
    );
  }

  async function selectTier(tier: "free" | "premium") {
    const current = summary?.isPremium ? "premium" : "free";
    if (tier === current || tierBusy) return;
    setTierBusy(tier);
    setTierError(null);
    try {
      await setSubscriptionTier(tier);
      onUsageChanged?.();
    } catch (err) {
      setTierError(err instanceof Error ? err.message : "לא ניתן לעדכן את המנוי");
    } finally {
      setTierBusy(null);
    }
  }



  return (

    <>

      <SafeModal visible={visible} transparent animationType="slide" onRequestClose={onClose}>

        <View style={styles.backdrop}>

          <View style={styles.sheet}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.sheetScroll}
            >
            <Text style={styles.title}>הגדרות</Text>
            <View style={styles.hebrewRow}>
              <Text style={styles.rowText}>תאריך עברי</Text>
              <Switch
                value={hebrewOn}
                onValueChange={(next) => {
                  setHebrewOn(next);
                  void setHebrewCalendarEnabled(next);
                }}
                accessibilityLabel="הצג תאריך עברי"
              />
            </View>

            <SettingsMenuRow
              icon="keyboard"
              label={displayName}
              detail={accountEmail}
              accessibilityLabel={accountEmail ? `${displayName}, ${accountEmail}` : displayName}
              onPress={() => setUserVisible(true)}
            />
            <SettingsMenuRow
              icon="whatsapp"
              label="וואטסאפ — חיבור"
              onPress={() => setPhoneVisible(true)}
            />
            <SettingsMenuRow icon="mic" label="הקלטה קולית" onPress={() => setVoiceVisible(true)} />
            <SettingsMenuRow logo={babisnapLogo} label="BabiSnap" onPress={() => setBabisnapVisible(true)} />
            <SettingsMenuRow icon="image" label="סריקת מחברת" onPress={() => setNotebookVisible(true)} />
            <SettingsMenuRow icon="edit" label="קליטת טקסט" onPress={() => setTextVisible(true)} />
            <SettingsMenuRow
              icon="calendar"
              label={calendarLinked ? "יומן מחובר — נתק" : "יומן BabiTk"}
              onPress={() => void connectCalendar()}
            />
            <SettingsMenuRow
              icon="star"
              label="מנוי"
              onPress={() => {
                setTierError(null);
                setPremiumVisible(true);
              }}
            />
            <SettingsMenuRow icon="tag" label="ניהול תגיות" onPress={() => setTagsVisible(true)} />
            <SettingsMenuRow
              icon="list"
              label="הגדרות בורדים"
              onPress={() => {
                setBoardsVisible(true);
                onClose();
              }}
            />
            <SettingsMenuRow icon="trash" label="סל מחזור" onPress={() => setTrashVisible(true)} />

            <View style={styles.updateBox}>
              <Text style={styles.updateVersion}>
                גרסה מותקנת: {INSTALLED_BUILD_SHA ? `build ${shortBuild(INSTALLED_BUILD_SHA)}` : "פיתוח"}
              </Text>
              <Pressable
                style={[styles.updateButton, updateChecking && styles.buttonDisabled]}
                onPress={() => void checkForUpdates()}
                disabled={updateChecking}
                accessibilityRole="button"
              >
                <Text style={styles.updateButtonText}>בדוק עדכונים</Text>
              </Pressable>
              {updateMsg ? <Text style={styles.updateMsg}>{updateMsg}</Text> : null}
            </View>

            {isDemoMode ? (
              <SettingsMenuRow
                icon="document"
                label="נתוני בדיקה"
                onPress={() => setTestDataVisible(true)}
              />
            ) : null}

            {onSignOut ? (
              <Pressable
                style={styles.signOut}
                onPress={onSignOut}
                accessibilityRole="button"
                accessibilityLabel="התנתק"
              >
                <Text style={styles.signOutText}>התנתק</Text>
              </Pressable>
            ) : null}

            <Pressable style={styles.close} onPress={onClose}>
              <Text style={styles.closeText}>סגור</Text>
            </Pressable>
            </ScrollView>
          </View>

        </View>

      </SafeModal>



      <SafeModal visible={userVisible} transparent animationType="fade" onRequestClose={() => setUserVisible(false)}>

        <View style={styles.subBackdrop}>

          <View style={styles.subSheet}>

            <Text style={[styles.subTitle, accountEmail ? styles.subTitleTight : null]}>{displayName}</Text>
            {accountEmail ? <Text style={styles.accountEmail}>{accountEmail}</Text> : null}

            {profileLoading ? (

              <ActivityIndicator color="#4f46e5" />

            ) : profile ? (
              <>
                {profileEmail && profileEmail !== accountEmail ? (
                  <Text style={styles.accountEmail}>{profileEmail}</Text>
                ) : null}
                <ChangePasswordSection email={profile.email} />
                <AccountDataSection />
              </>
            ) : (

              <Text style={styles.profileError}>לא ניתן לטעון את פרטי המשתמש.</Text>

            )}

            <Pressable style={styles.subClose} onPress={() => setUserVisible(false)}>

              <Text style={styles.closeText}>סגור</Text>

            </Pressable>

          </View>

        </View>

      </SafeModal>



      <SafeModal

        visible={premiumVisible}

        transparent

        animationType="fade"

        onRequestClose={() => setPremiumVisible(false)}

      >

        <View style={styles.subBackdrop}>

          <View style={styles.subSheet}>

            <Text style={styles.subTitle}>מנוי</Text>
            <Text style={styles.usageText}>
              בחרו חשבון רגיל או Premium. ניהול משתמשים אחרים יתווסף למנהל המערכת בהמשך.
            </Text>

            {summary ? (
              <>
                <Pressable
                  style={[
                    styles.planCard,
                    !summary.isPremium && styles.planCardCurrent,
                    Boolean(tierBusy) && styles.buttonDisabled,
                  ]}
                  onPress={() => void selectTier("free")}
                  disabled={Boolean(tierBusy)}
                >
                  <Text style={styles.planTitle}>חשבון רגיל</Text>
                  <Text style={styles.usageText}>מכסות חודשיות ל-AI, תמלול ו-OCR.</Text>
                  {!summary.isPremium ? (
                    <Text style={styles.usageText}>
                      תמלול: {Math.ceil(summary.audio.used / 60)}/
                      {Math.ceil(summary.audio.allocated / 60)} דק׳ · AI: {summary.aiParses.used}/
                      {summary.aiParses.allocated}
                    </Text>
                  ) : null}
                  <Text style={styles.planHint}>
                    {!summary.isPremium
                      ? "מנוי נוכחי"
                      : tierBusy === "free"
                        ? "מעדכן..."
                        : "מעבר לחשבון רגיל"}
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.planCard,
                    summary.isPremium && styles.planCardPremium,
                    Boolean(tierBusy) && styles.buttonDisabled,
                  ]}
                  onPress={() => void selectTier("premium")}
                  disabled={Boolean(tierBusy)}
                >
                  <Text style={styles.planTitlePremium}>Premium</Text>
                  <Text style={styles.usageText}>גישה בלתי מוגבלת ל-AI, תמלול ו-OCR.</Text>
                  <Text style={styles.planHintPremium}>
                    {summary.isPremium
                      ? "מנוי נוכחי"
                      : tierBusy === "premium"
                        ? "מעדכן..."
                        : "שדרוג ל-Premium"}
                  </Text>
                </Pressable>
              </>
            ) : (
              <ActivityIndicator color="#4f46e5" />
            )}
            {tierError ? <Text style={styles.tierError}>{tierError}</Text> : null}

            <Pressable style={styles.subClose} onPress={() => setPremiumVisible(false)}>

              <Text style={styles.closeText}>סגור</Text>

            </Pressable>

          </View>

        </View>

      </SafeModal>




      <TagSettingsScreen

        visible={tagsVisible}

        onClose={() => setTagsVisible(false)}

      />



      <PhoneLinkScreen
        visible={phoneVisible}
        userId={userId}
        summary={summary}
        onClose={() => setPhoneVisible(false)}
      />



      <ChannelSettingsModal
        visible={voiceVisible}
        channelId="voice"
        summary={summary}
        onClose={() => setVoiceVisible(false)}
      />

      <BabiSnapSettings visible={babisnapVisible} onClose={() => setBabisnapVisible(false)} />



      <ChannelSettingsModal
        visible={notebookVisible}
        channelId="notebook"
        summary={summary}
        onClose={() => setNotebookVisible(false)}
      />



      <ChannelSettingsModal
        visible={textVisible}
        channelId="text"
        summary={summary}
        onClose={() => setTextVisible(false)}
      />

      <TrashScreen
        visible={trashVisible}
        onClose={() => setTrashVisible(false)}
        userId={userId}
      />

      <BoardSettingsScreen
        visible={boardsVisible}
        userId={userId}
        userEmail={userEmail}
        onClose={() => setBoardsVisible(false)}
      />

      <TestDataScreen
        visible={testDataVisible}
        onClose={() => setTestDataVisible(false)}
        onChanged={() => onDataChanged?.()}
      />

    </>

  );

}



const styles = StyleSheet.create({

  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)" },

  sheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 32,
    maxHeight: "88%",
  },
  sheetScroll: {
    paddingBottom: 8,
  },

  title: { fontSize: 18, fontWeight: "800", textAlign: "right", marginBottom: 16 },
  hebrewRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
    marginBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },

  row: {

    paddingVertical: 14,

    borderBottomWidth: 1,

    borderBottomColor: "#f1f5f9",

  },

  rowInner: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
  },

  rowText: { fontSize: 15, textAlign: "right", color: "#334155" },
  rowCopy: { flex: 1, alignItems: "flex-end" },
  rowDetail: { fontSize: 12, color: "#64748b", textAlign: "right", marginTop: 2 },
  rowLogo: { width: 20, height: 20, borderRadius: 10 },
  updateBox: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
    gap: 8,
    alignItems: "flex-end",
  },
  updateVersion: { fontSize: 13, color: "#64748b", textAlign: "right" },
  updateButton: {
    backgroundColor: "#ecfdf5",
    borderWidth: 1,
    borderColor: "#a7f3d0",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  updateButtonText: { color: "#047857", fontWeight: "800", fontSize: 15 },
  updateMsg: { fontSize: 13, color: "#334155", textAlign: "right" },

  signOut: {
    marginTop: 16,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#fecaca",
    backgroundColor: "#fef2f2",
    borderRadius: 12,
    paddingVertical: 12,
  },
  signOutText: { color: "#b91c1c", fontSize: 15, fontWeight: "700" },
  close: { marginTop: 12, minHeight: 44, alignItems: "center", justifyContent: "center" },

  closeText: { color: "#64748b", fontSize: 15 },

  subBackdrop: {

    flex: 1,

    justifyContent: "center",

    backgroundColor: "rgba(0,0,0,0.4)",

    padding: 24,

  },

  subSheet: {

    backgroundColor: "#fff",

    borderRadius: 16,

    padding: 20,

  },

  subTitle: { fontSize: 18, fontWeight: "700", textAlign: "right", marginBottom: 12 },
  subTitleTight: { marginBottom: 2 },
  accountEmail: { fontSize: 13, color: "#64748b", textAlign: "right", marginBottom: 12 },

  profileError: { fontSize: 14, color: "#64748b", textAlign: "right", marginBottom: 8 },

  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  toggleCopy: { flex: 1 },
  toggleLabel: { fontSize: 15, color: "#0f172a", textAlign: "right", fontWeight: "600" },
  toggleDisabled: { color: "#94a3b8" },
  toggleHint: { fontSize: 12, color: "#64748b", textAlign: "right", marginTop: 4 },
  notificationsScroll: { maxHeight: 420 },
  overdueTimingBox: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
    backgroundColor: "#f8fafc",
    gap: 8,
  },
  overdueTimingLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
    textAlign: "right",
  },
  overdueTimingLabelSpaced: { marginTop: 4 },
  overdueChipRow: {
    flexDirection: "row-reverse",
    flexWrap: "wrap",
    gap: 6,
  },
  overdueChip: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "#fff",
  },
  overdueChipActive: {
    borderColor: "#2563eb",
    backgroundColor: "#dbeafe",
  },
  overdueChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
  },
  overdueChipTextActive: { color: "#1d4ed8" },
  usageText: { fontSize: 15, color: "#334155", textAlign: "right", marginBottom: 12 },
  planCard: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  planCardCurrent: {
    borderColor: "#1e293b",
    backgroundColor: "#f8fafc",
  },
  planCardPremium: {
    borderColor: "#047857",
    backgroundColor: "#ecfdf5",
  },
  planTitle: { fontSize: 16, fontWeight: "700", color: "#0f172a", textAlign: "right" },
  planTitlePremium: { fontSize: 16, fontWeight: "700", color: "#064e3b", textAlign: "right" },
  planHint: { fontSize: 12, color: "#64748b", textAlign: "right", marginTop: 8 },
  planHintPremium: { fontSize: 12, color: "#047857", textAlign: "right", marginTop: 8, fontWeight: "600" },
  buttonDisabled: { opacity: 0.6 },
  tierError: { fontSize: 13, color: "#dc2626", textAlign: "right", marginBottom: 8 },
  subClose: { marginTop: 16, alignItems: "center" },

});

