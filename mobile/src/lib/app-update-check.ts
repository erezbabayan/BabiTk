import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  APP_UPDATE_API_URL,
  APP_UPDATE_FETCH_TIMEOUT_MS,
  isUpdateAvailable,
  normalizeBuildSha,
  parseLatestRelease,
  shouldRunAutoCheck,
  snoozeUntil,
  type LatestRelease,
} from "./app-update";

const LAST_CHECK_KEY = "babitk:update-last-check";
const SNOOZE_KEY = "babitk:update-snoozed-until";

/** Commit SHA embedded by the Android release workflow; "" in dev builds. */
export const INSTALLED_BUILD_SHA = normalizeBuildSha(process.env.EXPO_PUBLIC_BUILD_SHA);

export type AvailableUpdate = LatestRelease & { installedSha: string };
export type UpdateCheckResult =
  | { status: "latest" }
  | { status: "update"; update: AvailableUpdate }
  | { status: "failed" };

type Listener = (update: AvailableUpdate | null) => void;
const listeners = new Set<Listener>();
let current: AvailableUpdate | null = null;
let autoRunning = false;

function publish(update: AvailableUpdate | null): void {
  current = update;
  for (const listener of listeners) listener(update);
}

export function subscribeAppUpdate(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

async function readNumber(key: string): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

async function writeNumber(key: string, value: number): Promise<void> {
  try {
    await AsyncStorage.setItem(key, String(value));
  } catch {
    // Storage unavailable: the next open simply checks again.
  }
}

/** null on any failure (offline, timeout, rate limit, bad JSON, non-android tag). */
async function fetchLatestRelease(): Promise<LatestRelease | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APP_UPDATE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(APP_UPDATE_API_URL, {
      signal: controller.signal,
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return null;
    return parseLatestRelease(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function compare(): Promise<UpdateCheckResult> {
  const latest = await fetchLatestRelease();
  if (!latest) return { status: "failed" };
  // The check time is saved only after a valid answer, so a failed check retries next time.
  await writeNumber(LAST_CHECK_KEY, Date.now());
  if (isUpdateAvailable(INSTALLED_BUILD_SHA, latest.sha)) {
    return { status: "update", update: { ...latest, installedSha: INSTALLED_BUILD_SHA } };
  }
  return { status: "latest" };
}

/** Called on open / return to foreground. Silent unless a newer build exists. */
export async function runAutoUpdateCheck(): Promise<void> {
  if (autoRunning || current) return;
  autoRunning = true;
  try {
    const now = Date.now();
    const [lastCheckAt, snoozedUntil] = await Promise.all([
      readNumber(LAST_CHECK_KEY),
      readNumber(SNOOZE_KEY),
    ]);
    if (!shouldRunAutoCheck({ installedSha: INSTALLED_BUILD_SHA, lastCheckAt, snoozedUntil, now })) {
      return;
    }
    const result = await compare();
    if (result.status === "update") publish(result.update);
  } catch {
    // Never let the update check disturb the app.
  } finally {
    autoRunning = false;
  }
}

/** «בדוק עדכונים»: always checks (ignores the 24 h limit and the snooze). */
export async function runManualUpdateCheck(): Promise<UpdateCheckResult> {
  if (!INSTALLED_BUILD_SHA) return { status: "failed" };
  try {
    const result = await compare();
    if (result.status === "update") publish(result.update);
    return result;
  } catch {
    return { status: "failed" };
  }
}

/** «מאוחר יותר» and «עדכן עכשיו» both hide the prompt for 24 h. */
export async function snoozeAppUpdate(): Promise<void> {
  await writeNumber(SNOOZE_KEY, snoozeUntil(Date.now()));
  publish(null);
}
