/**
 * Action buttons on item reminder notifications (Android).
 *
 * «בוצע» does not open the app (opensAppToForeground: false). Every tap is
 * persisted as a pending done (reminder-done-queue.ts), sent at once (signed
 * request, then session PATCH) and retried on the next JS wake until the server
 * confirms. The failure notice is shown only from a live process after a read
 * proves the item is still open — never pre-scheduled in the OS, which fired
 * falsely when Android froze the process after a successful write (9 Dec).
 * Snooze buttons («עוד שעה» / «מחר 09:00») also stay in the background: the tap
 * is persisted as a pending snooze (reminder-snooze-queue.ts) with its target
 * time fixed at tap time, written at once, and retried on the next JS wake until
 * the server confirms. Before, they opened the app and a snooze that ran before
 * the session was ready (or was cut off) was dropped silently.
 * The live-app listener and the headless task share `handled`. Defined at
 * module scope so a killed-app run registers the task. Writes use the signed-in
 * Supabase client (RLS: own rows only).
 */
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";

import {
  requireSupabase,
  isSupabaseConfigured,
  supabaseProjectUrl,
  supabasePublicAnonKey,
} from "./supabase";
import {
  buildReminderDoneServerRequest,
  REMINDER_DONE_FAST_TIMEOUT_MS,
  reminderDoneOutcomeFromServer,
  reminderDoneTap,
  reminderDoneTokenFromContent,
} from "./reminder-done-server";
import {
  appendDoneLog,
  attemptPendingDone,
  createSerialQueue,
  decideAfterAttempt,
  DONE_LOG_STORAGE_KEY,
  parseDoneLog,
  parsePendingDones,
  PENDING_DONE_STORAGE_KEY,
  removePendingDone,
  upsertPendingDone,
  type AttemptDeps,
  type AttemptResult,
  type DoneLogEntry,
  type PendingDone,
} from "./reminder-done-queue";
import {
  attemptPendingSnooze,
  bumpPendingSnooze,
  isPendingSnoozeStale,
  parsePendingSnoozes,
  PENDING_SNOOZE_STORAGE_KEY,
  removePendingSnooze,
  upsertPendingSnooze,
  type PendingSnooze,
  type SnoozeWriteResult,
} from "./reminder-snooze-queue";
import { isWidgetRefreshPushPayload } from "../widget/widget-push";
import { ANDROID_REMINDER_CHANNEL_ID, ensureAndroidReminderChannel } from "./local-notifications";
import {
  buildReminderDoneFallbackNotification,
  reminderDoneItemState,
  REMINDER_DONE_VERIFY_TIMEOUT_MS,
  REMINDER_DONE_WRITE_TIMEOUT_MS,
  withDeadline,
  type ReminderDoneItemState,
} from "./reminder-done-fallback";
import {
  buildReminderActionPatch,
  buildReminderDonePatch,
  headlessReminderFromTaskPayload,
  REMINDER_ACTIONABLE_STATUSES,
  parseReminderAction,
  REMINDER_CATEGORY_BUTTONS,
  reminderItemIdFromContent,
  reminderSnoozeDueAt,
  type ReminderActionItem,
} from "./reminder-notification-actions";

export const REMINDER_ACTION_TASK = "BABITK_REMINDER_ACTION_TASK";

const handled = new Set<string>();

function responseKey(response: Notifications.NotificationResponse): string {
  return `${response.notification.request.identifier}|${response.actionIdentifier}`;
}

export async function registerReminderNotificationCategories(): Promise<void> {
  if (Platform.OS === "web") return;
  await Promise.all(
    Object.entries(REMINDER_CATEGORY_BUTTONS).map(([identifier, buttons]) =>
      Notifications.setNotificationCategoryAsync(
        identifier,
        buttons.map((button) => ({
          identifier: button.identifier,
          buttonTitle: button.buttonTitle,
          options: { opensAppToForeground: button.opensAppToForeground },
        })),
      ),
    ),
  );
}

async function applyReminderAction(
  itemId: string,
  action: "done" | "hour" | "tomorrow",
  snoozeDueAt?: string,
): Promise<boolean> {
  // No usable session is a failure to retry (pending queue), never a silent no-op.
  if (!isSupabaseConfigured) {
    throw new Error(action === "done" ? "reminder_done_not_configured" : "reminder_snooze_not_configured");
  }
  const supabase = requireSupabase();
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) {
    throw new Error(action === "done" ? "reminder_done_no_session" : "reminder_snooze_no_session");
  }
  if (action === "done") {
    const { data: updated, error: doneError } = await supabase
      .from("mindtasker_items")
      .update(buildReminderDonePatch(new Date()))
      .eq("id", itemId)
      .eq("is_actionable", true)
      .in("status", [...REMINDER_ACTIONABLE_STATUSES])
      .is("deleted_at", null)
      .select("id");
    if (doneError) throw doneError;
    return Array.isArray(updated) && updated.length > 0;
  }
  const { data, error } = await supabase
    .from("mindtasker_items")
    .select("id, title, content, is_actionable, status, due_date, metadata, deleted_at")
    .eq("id", itemId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  const patch = buildReminderActionPatch(data as ReminderActionItem, action, new Date(), snoozeDueAt);
  if (!patch) return false;
  const { error: updateError } = await supabase
    .from("mindtasker_items")
    .update(patch)
    .eq("id", itemId);
  if (updateError) throw updateError;
  return true;
}

/**
 * Fast path: one POST with the push's signed token. No session, no refresh,
 * no SecureStore. Returns null when not confirmed (caller uses the session path).
 */
async function completeViaSignedToken(
  itemId: string,
  token: string,
): Promise<"applied" | "no_change" | null> {
  if (!isSupabaseConfigured) return null;
  const { url, init } = buildReminderDoneServerRequest(
    supabaseProjectUrl,
    itemId,
    token,
    supabasePublicAnonKey,
  );
  const response = await fetch(url, init);
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return reminderDoneOutcomeFromServer(response.status, body);
}

/** Read-back used before reporting a failed «בוצע»: did the item land as done anyway? */
async function readReminderDoneItemState(itemId: string): Promise<ReminderDoneItemState> {
  const supabase = requireSupabase();
  const { data, error } = await supabase
    .from("mindtasker_items")
    .select("id, status, is_actionable, deleted_at")
    .eq("id", itemId)
    .maybeSingle();
  if (error) throw error;
  return reminderDoneItemState(data);
}

async function cancelReminderDoneFallback(itemId: string): Promise<void> {
  const identifier = buildReminderDoneFallbackNotification(itemId).identifier;
  await Notifications.cancelScheduledNotificationAsync(identifier).catch(() => undefined);
  await Notifications.dismissNotificationAsync(identifier).catch(() => undefined);
}

async function presentReminderDoneFallbackNow(itemId: string): Promise<void> {
  await cancelReminderDoneFallback(itemId);
  if (Platform.OS === "android") await ensureAndroidReminderChannel();
  const notice = buildReminderDoneFallbackNotification(itemId);
  await Notifications.scheduleNotificationAsync({
    identifier: notice.identifier,
    content: {
      title: notice.title,
      body: notice.body,
      data: notice.data,
      sound: true,
      ...(Platform.OS === "android"
        ? { priority: Notifications.AndroidNotificationPriority.HIGH }
        : {}),
    },
    trigger: Platform.OS === "android" ? { channelId: ANDROID_REMINDER_CHANNEL_ID } : null,
  });
}

const pendingSerial = createSerialQueue();
const logSerial = createSerialQueue();
/** Items with an attempt running in this JS runtime (tap or flush). */
const inFlight = new Set<string>();
/** Same item «בוצע» seen again within this window (listener + task, replay): skip. */
const RECENT_DONE_WINDOW_MS = 60_000;
const recentDone = new Map<string, number>();

async function loadPendingDones(): Promise<PendingDone[]> {
  return parsePendingDones(await AsyncStorage.getItem(PENDING_DONE_STORAGE_KEY));
}

function mutatePendingDones(change: (list: PendingDone[]) => PendingDone[]): Promise<void> {
  return pendingSerial(async () => {
    const next = change(await loadPendingDones());
    await AsyncStorage.setItem(PENDING_DONE_STORAGE_KEY, JSON.stringify(next));
  });
}

/** On-device path log (last 40 events, no tokens): what each «בוצע» did. */
function logDone(itemId: string, event: string): void {
  void logSerial(async () => {
    const log = parseDoneLog(await AsyncStorage.getItem(DONE_LOG_STORAGE_KEY));
    await AsyncStorage.setItem(
      DONE_LOG_STORAGE_KEY,
      JSON.stringify(appendDoneLog(log, { at: Date.now(), item: itemId, event })),
    );
  }).catch(() => undefined);
}

export async function readReminderDoneLog(): Promise<DoneLogEntry[]> {
  return parseDoneLog(await AsyncStorage.getItem(DONE_LOG_STORAGE_KEY).catch(() => null));
}

function pendingDoneDeps(itemId: string): AttemptDeps {
  return {
    // completeViaSignedToken calls fetch before its first await: the request leaves now.
    signed: (token) => withDeadline(completeViaSignedToken(itemId, token), REMINDER_DONE_FAST_TIMEOUT_MS),
    session: () => withDeadline(applyReminderAction(itemId, "done"), REMINDER_DONE_WRITE_TIMEOUT_MS),
    readState: () => withDeadline(readReminderDoneItemState(itemId), REMINDER_DONE_VERIFY_TIMEOUT_MS),
    log: (event) => logDone(itemId, event),
  };
}

async function settlePendingDone(entry: PendingDone, result: AttemptResult): Promise<void> {
  const decision = decideAfterAttempt(entry, result, Date.now());
  logDone(entry.itemId, `${result}:${decision.action}`);
  if (decision.action === "clear") {
    await mutatePendingDones((list) => removePendingDone(list, entry.itemId));
    // A notice from an earlier attempt (or an old build's scheduled one) is now wrong: remove it.
    await cancelReminderDoneFallback(entry.itemId);
    return;
  }
  if (decision.action === "drop") {
    await mutatePendingDones((list) => removePendingDone(list, entry.itemId));
    if (decision.notify) await presentReminderDoneFallbackNow(entry.itemId);
    return;
  }
  const kept = decision.entry;
  await mutatePendingDones((list) => {
    const stored = list.find((e) => e.itemId === kept.itemId);
    // Keep a newer token a later tap may have stored meanwhile.
    return upsertPendingDone(removePendingDone(list, kept.itemId), {
      ...kept,
      token: stored?.token ?? kept.token,
    });
  });
  if (decision.action === "notify_keep") await presentReminderDoneFallbackNow(entry.itemId);
}

async function runPendingDone(entry: PendingDone, start: () => Promise<AttemptResult>): Promise<AttemptResult> {
  inFlight.add(entry.itemId);
  try {
    const result = await start();
    await settlePendingDone(entry, result).catch(() => undefined);
    return result;
  } finally {
    inFlight.delete(entry.itemId);
  }
}

let flushing: Promise<void> | null = null;

const pendingSnoozeSerial = createSerialQueue();

async function loadPendingSnoozes(): Promise<PendingSnooze[]> {
  return parsePendingSnoozes(await AsyncStorage.getItem(PENDING_SNOOZE_STORAGE_KEY));
}

function mutatePendingSnoozes(
  change: (list: PendingSnooze[]) => PendingSnooze[],
): Promise<void> {
  return pendingSnoozeSerial(async () => {
    const next = change(await loadPendingSnoozes());
    await AsyncStorage.setItem(PENDING_SNOOZE_STORAGE_KEY, JSON.stringify(next));
  });
}

async function writePendingSnooze(entry: PendingSnooze): Promise<SnoozeWriteResult> {
  const applied = await withDeadline(
    applyReminderAction(entry.itemId, entry.kind, entry.dueAt),
    REMINDER_DONE_WRITE_TIMEOUT_MS,
  );
  return applied ? "applied" : "no_change";
}

async function runPendingSnooze(entry: PendingSnooze): Promise<void> {
  const result = await attemptPendingSnooze(entry, {
    write: writePendingSnooze,
    log: (event) => logDone(entry.itemId, event),
  });
  await mutatePendingSnoozes((list) =>
    result === "settled" ? removePendingSnooze(list, entry) : bumpPendingSnooze(list, entry),
  ).catch(() => undefined);
}

let flushingSnoozes: Promise<void> | null = null;

/** Retry every stored snooze tap the server has not confirmed yet. */
export function flushPendingReminderSnoozes(): Promise<void> {
  if (Platform.OS === "web") return Promise.resolve();
  if (!flushingSnoozes) {
    flushingSnoozes = (async () => {
      let list: PendingSnooze[];
      try {
        list = await pendingSnoozeSerial(loadPendingSnoozes);
      } catch {
        return;
      }
      for (const entry of list) {
        if (isPendingSnoozeStale(entry, Date.now())) {
          await mutatePendingSnoozes((l) => removePendingSnooze(l, entry)).catch(() => undefined);
          continue;
        }
        await runPendingSnooze(entry).catch(() => undefined);
      }
    })().finally(() => {
      flushingSnoozes = null;
    });
  }
  return flushingSnoozes;
}

/**
 * Retry every stored «בוצע» the server has not confirmed yet. Runs on app start,
 * when the app comes back, and on every background wake (widget push, reminder).
 */
export function flushPendingReminderDones(): Promise<void> {
  if (Platform.OS === "web") return Promise.resolve();
  if (!flushing) {
    flushing = (async () => {
      let list: PendingDone[];
      try {
        list = await pendingSerial(loadPendingDones);
      } catch {
        return;
      }
      for (const entry of list) {
        if (inFlight.has(entry.itemId)) continue;
        logDone(entry.itemId, `retry_${entry.attempts + 1}`);
        await runPendingDone(entry, () => attemptPendingDone(entry, pendingDoneDeps(entry.itemId))).catch(
          () => undefined,
        );
      }
    })().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

/**
 * Handle a button tap. Returns true when the response was a reminder button
 * (handled here), false for body taps and unrelated notifications.
 */
export async function handleReminderActionResponse(
  response: Notifications.NotificationResponse,
): Promise<boolean> {
  const action = parseReminderAction(response.actionIdentifier);
  if (!action || action === "open") return false;
  // Background/killed task payloads are raw bundles: data may only be in content.dataString.
  const itemId = reminderItemIdFromContent(response.notification?.request?.content);
  if (!itemId) return false;
  const key = responseKey(response);
  // The listener and the background task can both see one tap while the app is alive.
  if (handled.has(key)) return true;
  handled.add(key);
  const dismissReminder = () =>
    Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(
      () => undefined,
    );
  if (action === "done") {
    const now = Date.now();
    const seen = recentDone.get(itemId);
    if (inFlight.has(itemId) || (seen !== undefined && now - seen < RECENT_DONE_WINDOW_MS)) {
      await dismissReminder();
      return true;
    }
    recentDone.set(itemId, now);
    const entry: PendingDone = {
      itemId,
      token: reminderDoneTokenFromContent(response.notification?.request?.content),
      tappedAt: now,
      attempts: 0,
    };
    // 1) the request leaves first, 2) the tap is saved, 3) the reminder disappears,
    // 4) we wait. If Android freezes us here, the saved entry is retried on the next
    // wake; a lost answer can never produce a failure notice.
    const result = await runPendingDone(entry, () =>
      reminderDoneTap({
        start: () => {
          const attempt = attemptPendingDone(entry, pendingDoneDeps(itemId));
          logDone(itemId, entry.token ? "tap_signed" : "tap_no_token");
          const saved = mutatePendingDones((list) => upsertPendingDone(list, entry)).catch(() => undefined);
          return Promise.all([attempt, saved]).then(([value]) => value);
        },
        dismiss: dismissReminder,
      }),
    ).catch((): AttemptResult => "unknown");
    if (result !== "confirmed") {
      handled.delete(key);
      recentDone.delete(itemId);
    }
    return true;
  }
  // Snooze: save the tap (with its target time) first, dismiss, then write.
  // If Android freezes us before the write lands, the saved entry is retried.
  const tappedAt = Date.now();
  const entry: PendingSnooze = {
    itemId,
    kind: action,
    dueAt: reminderSnoozeDueAt(action, new Date(tappedAt)),
    tappedAt,
    attempts: 0,
  };
  await mutatePendingSnoozes((list) => upsertPendingSnooze(list, entry)).catch(() => undefined);
  await dismissReminder();
  await runPendingSnooze(entry);
  return true;
}

function isNotificationResponse(value: unknown): value is Notifications.NotificationResponse {
  return Boolean(
    value &&
      typeof value === "object" &&
      "actionIdentifier" in value &&
      "notification" in value,
  );
}

/**
 * Server reminders arrive as headless (data-only) pushes so the buttons work in
 * every app state: a tray-rendered Notification Message never gets categories
 * on Android (https://github.com/expo/expo/issues/36282). Present it here as a
 * local notification with the category; the task runs in foreground,
 * background and killed states.
 */
export async function presentHeadlessReminder(payload: unknown): Promise<boolean> {
  const reminder = headlessReminderFromTaskPayload(payload);
  if (!reminder) return false;
  // Make sure the stored button categories are this build's (snoozes stay in the
  // background) before the notification and its button PendingIntents are built.
  await registerReminderNotificationCategories().catch(() => undefined);
  if (Platform.OS === "android") await ensureAndroidReminderChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: reminder.identifier,
    content: {
      title: reminder.title,
      body: reminder.body,
      data: reminder.data,
      categoryIdentifier: reminder.categoryId,
      sound: true,
      priority: Notifications.AndroidNotificationPriority.MAX,
    },
    trigger: Platform.OS === "android" ? { channelId: ANDROID_REMINDER_CHANNEL_ID } : null,
  });
  return true;
}

if (Platform.OS !== "web" && !TaskManager.isTaskDefined(REMINDER_ACTION_TASK)) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    REMINDER_ACTION_TASK,
    async ({ data }) => {
      if (isNotificationResponse(data)) {
        await handleReminderActionResponse(data);
        return;
      }
      if (Platform.OS === "android" && isWidgetRefreshPushPayload(data)) {
        // Silent server push: an item was added/changed. Redraw the home-screen widget.
        try {
          const { refreshWidgetInBackground } = require("../widget/widget-refresh") as typeof import("../widget/widget-refresh");
          await refreshWidgetInBackground({ force: true });
        } catch {
          // Best-effort: the widget keeps its last snapshot.
        }
        await flushPendingReminderDones().catch(() => undefined);
      await flushPendingReminderSnoozes().catch(() => undefined);
        return;
      }
      try {
        await presentHeadlessReminder(data);
      } catch (error) {
        console.warn(
          "[reminder-push] present failed:",
          error instanceof Error ? error.message : "unknown",
        );
      }
      await flushPendingReminderDones().catch(() => undefined);
      await flushPendingReminderSnoozes().catch(() => undefined);
    },
  );
}

let setupStarted = false;

/** Register categories + background task once per JS runtime. Safe to call repeatedly. */
export function setupReminderNotificationActions(): void {
  if (setupStarted || Platform.OS === "web") return;
  setupStarted = true;
  void registerReminderNotificationCategories().catch((error) => {
    console.warn(
      "[reminder-action] categories skipped:",
      error instanceof Error ? error.message : "unknown",
    );
  });
  void Notifications.registerTaskAsync(REMINDER_ACTION_TASK).catch((error) => {
    console.warn(
      "[reminder-action] task skipped:",
      error instanceof Error ? error.message : "unknown",
    );
  });
}

setupReminderNotificationActions();
