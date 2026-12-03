/**
 * Action buttons on item reminder notifications (Android).
 *
 * «בוצע» does not open the app (opensAppToForeground: false). The write is one
 * short PATCH, and a delayed local notice is the safety net if the process is
 * frozen mid-update (#243). Snooze buttons still open the app (read-then-write).
 * The live-app listener and the headless task share `handled`. Defined at
 * module scope so a killed-app run registers the task. Writes use the signed-in
 * Supabase client (RLS: own rows only).
 */
import { Platform } from "react-native";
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
  completeReminderDone,
  reminderDoneOutcomeFromServer,
  reminderDoneTokenFromContent,
} from "./reminder-done-server";
import { isWidgetRefreshPushPayload } from "../widget/widget-push";
import { ANDROID_REMINDER_CHANNEL_ID, ensureAndroidReminderChannel } from "./local-notifications";
import {
  buildReminderDoneFallbackNotification,
  confirmReminderDoneOutcome,
  reminderDoneFallbackAfterWrite,
  reminderDoneItemState,
  reminderDoneWriteOutcomeFromError,
  REMINDER_DONE_FALLBACK_DELAY_SECONDS,
  REMINDER_DONE_WRITE_TIMEOUT_MS,
  withDeadline,
  type ReminderDoneItemState,
  type ReminderDoneWriteOutcome,
} from "./reminder-done-fallback";
import {
  buildReminderActionPatch,
  buildReminderDonePatch,
  headlessReminderFromTaskPayload,
  REMINDER_ACTIONABLE_STATUSES,
  parseReminderAction,
  REMINDER_CATEGORY_BUTTONS,
  reminderItemIdFromContent,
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
): Promise<boolean> {
  // «בוצע» with no usable session must surface as a failure (notice), not a silent no-op.
  if (!isSupabaseConfigured) {
    if (action === "done") throw new Error("reminder_done_not_configured");
    return false;
  }
  const supabase = requireSupabase();
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) {
    if (action === "done") throw new Error("reminder_done_no_session");
    return false;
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
  const patch = buildReminderActionPatch(data as ReminderActionItem, action, new Date());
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

/** Session path (#260/#267): conditional PATCH, then read-back before reporting a failure. */
async function completeViaSession(itemId: string): Promise<ReminderDoneWriteOutcome> {
  try {
    const applied = await withDeadline(
      applyReminderAction(itemId, "done"),
      REMINDER_DONE_WRITE_TIMEOUT_MS,
    );
    if (!applied) console.warn("[reminder-action] no change: done");
    return applied ? "applied" : "no_change";
  } catch (error) {
    console.warn(
      "[reminder-action] failed:",
      error instanceof Error ? error.message : "unknown",
    );
    return confirmReminderDoneOutcome(
      reminderDoneWriteOutcomeFromError(error),
      () => readReminderDoneItemState(itemId),
    );
  }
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

async function scheduleReminderDoneFallback(itemId: string): Promise<void> {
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
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: REMINDER_DONE_FALLBACK_DELAY_SECONDS,
      repeats: false,
      ...(Platform.OS === "android" ? { channelId: ANDROID_REMINDER_CHANNEL_ID } : {}),
    },
  });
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

async function finishReminderDoneWrite(itemId: string, outcome: ReminderDoneWriteOutcome): Promise<void> {
  if (reminderDoneFallbackAfterWrite(outcome) === "cancel") {
    await cancelReminderDoneFallback(itemId);
    return;
  }
  await presentReminderDoneFallbackNow(itemId);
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
    // Signed path first, before any other native call: the background process
    // only lives a few seconds after the tap. No pre-scheduled safety notice on
    // this path (it fired falsely when the process froze right after a
    // successful write). The reminder stays in the tray until the write is
    // confirmed, so a cut-off tap is visible and can simply be pressed again.
    const { outcome, via } = await completeReminderDone({
      token: reminderDoneTokenFromContent(response.notification?.request?.content),
      fast: (token) => completeViaSignedToken(itemId, token),
      beforeSession: async () => {
        // Session path (old pushes, or the signed call was not confirmed): keep the #260 safety net.
        await scheduleReminderDoneFallback(itemId).catch(() => undefined);
        await dismissReminder();
      },
      session: () => completeViaSession(itemId),
      onFastError: (error) =>
        console.warn(
          "[reminder-action] signed done failed:",
          error instanceof Error ? error.message : "unknown",
        ),
    });
    if (outcome === "failed" || outcome === "timeout") handled.delete(key);
    if (via === "signed") {
      await dismissReminder();
      return true;
    }
    await finishReminderDoneWrite(itemId, outcome).catch(() => undefined);
    return true;
  }
  // Snooze buttons open the app; dismiss right away so the tap feels done.
  await dismissReminder();
  try {
    const applied = await applyReminderAction(itemId, action);
    if (!applied) console.warn("[reminder-action] no change:", action);
  } catch (error) {
    handled.delete(key);
    console.warn(
      "[reminder-action] failed:",
      error instanceof Error ? error.message : "unknown",
    );
  }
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
