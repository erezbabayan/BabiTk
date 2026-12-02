/**
 * Pure helpers for the in-app «יש גרסה חדשה» prompt. No React Native imports,
 * so tests can load it.
 *
 * How it works: the Android release workflow embeds the commit SHA of every
 * build (EXPO_PUBLIC_BUILD_SHA) and publishes it under the tag `android-<sha>`.
 * The app compares its own SHA with the tag of `releases/latest`. Tags that are
 * not `android-<40 hex>` (for example a manual `v1.2` release) are ignored, so
 * an odd release can never trigger a prompt.
 */

export const APP_UPDATE_API_URL =
  "https://api.github.com/repos/erezbabayan/BabiTk/releases/latest";
export const APP_UPDATE_APK_URL =
  "https://github.com/erezbabayan/BabiTk/releases/latest/download/BabiTk.apk";

export const APP_UPDATE_FETCH_TIMEOUT_MS = 8_000;
export const APP_UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const APP_UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;

export const APP_UPDATE_MSG_UP_TO_DATE = "יש לך את הגרסה האחרונה";
export const APP_UPDATE_MSG_FAILED = "לא הצלחנו לבדוק";
export const APP_UPDATE_MSG_CHECKING = "בודק…";

const TAG_RE = /^android-([0-9a-f]{40})$/i;
const SHA_RE = /^[0-9a-f]{7,40}$/;

/** The SHA baked into this build, or "" when missing / malformed (dev builds). */
export function normalizeBuildSha(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim().toLowerCase();
  return SHA_RE.test(value) ? value : "";
}

/** `android-<40 hex>` → the SHA, anything else → "". */
export function parseReleaseTagSha(tag: unknown): string {
  if (typeof tag !== "string") return "";
  const match = TAG_RE.exec(tag.trim());
  return match ? match[1].toLowerCase() : "";
}

export function shortBuild(sha: string): string {
  return sha.slice(0, 7);
}

export type LatestRelease = {
  tag: string;
  sha: string;
  publishedAt: string | null;
};

/** Reads the releases/latest JSON; null when it is not a usable android build. */
export function parseLatestRelease(json: unknown): LatestRelease | null {
  if (!json || typeof json !== "object") return null;
  const record = json as { tag_name?: unknown; published_at?: unknown };
  const tag = typeof record.tag_name === "string" ? record.tag_name.trim() : "";
  const sha = parseReleaseTagSha(tag);
  if (!sha) return null;
  const publishedAt =
    typeof record.published_at === "string" && !Number.isNaN(Date.parse(record.published_at))
      ? record.published_at
      : null;
  return { tag, sha, publishedAt };
}

/** True only when both SHAs are known and differ (installed may be short or full). */
export function isUpdateAvailable(installedSha: string, latestSha: string): boolean {
  const installed = normalizeBuildSha(installedSha);
  const latest = normalizeBuildSha(latestSha);
  if (!installed || !latest) return false;
  return !(latest.startsWith(installed) || installed.startsWith(latest));
}

/** An automatic check is due when 24 h passed (or never ran / the clock went backwards). */
export function isCheckDue(lastCheckAt: number | null, now: number): boolean {
  if (lastCheckAt == null || !Number.isFinite(lastCheckAt) || lastCheckAt <= 0) return true;
  if (now < lastCheckAt) return true;
  return now - lastCheckAt >= APP_UPDATE_CHECK_INTERVAL_MS;
}

/** «מאוחר יותר» hides the prompt for 24 h. A snooze far in the future (bad clock) is ignored. */
export function isSnoozed(snoozedUntil: number | null, now: number): boolean {
  if (snoozedUntil == null || !Number.isFinite(snoozedUntil)) return false;
  if (now >= snoozedUntil) return false;
  return snoozedUntil - now <= APP_UPDATE_SNOOZE_MS;
}

export function snoozeUntil(now: number): number {
  return now + APP_UPDATE_SNOOZE_MS;
}

/** Whether the automatic check should even hit the network right now. */
export function shouldRunAutoCheck(input: {
  installedSha: string;
  lastCheckAt: number | null;
  snoozedUntil: number | null;
  now: number;
}): boolean {
  if (!normalizeBuildSha(input.installedSha)) return false;
  if (isSnoozed(input.snoozedUntil, input.now)) return false;
  return isCheckDue(input.lastCheckAt, input.now);
}

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** «היום 15:21» / «אתמול 09:05» / «02/12 15:21», in the phone's local time. */
export function formatPublished(iso: string | null, now: number): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const date = new Date(ms);
  const today = new Date(now);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(today) - startOfDay(date)) / 86_400_000);
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (dayDiff === 0) return `היום ${time}`;
  if (dayDiff === 1) return `אתמול ${time}`;
  return `${two(date.getDate())}/${two(date.getMonth() + 1)} ${time}`;
}
