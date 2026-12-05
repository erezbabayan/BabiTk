import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BABITK_APK_URL } from "../../../shared/babitkApk.ts";
import {
  APP_UPDATE_APK_URL,
  APP_UPDATE_CHECK_INTERVAL_MS,
  APP_UPDATE_SNOOZE_MS,
  formatPublished,
  isCheckDue,
  isSnoozed,
  isUpdateAvailable,
  normalizeBuildSha,
  parseLatestRelease,
  parseReleaseTagSha,
  shortBuild,
  shouldRunAutoCheck,
  snoozeUntil,
} from "./app-update.ts";

const SHA_A = "6ce9df4fde16c331c241c5b3adb11346ec60905c";
const SHA_B = "568b384f0e772abf432711a199809d4b1c0d34c8";
const HOUR = 3_600_000;

describe("app update URLs", () => {
  it("opens the permanent APK link", () => {
    assert.equal(APP_UPDATE_APK_URL, BABITK_APK_URL);
  });
});

describe("tag and sha parsing", () => {
  it("reads android-<sha> tags only", () => {
    assert.equal(parseReleaseTagSha(`android-${SHA_A}`), SHA_A);
    assert.equal(parseReleaseTagSha(`  android-${SHA_A.toUpperCase()} `), SHA_A);
    assert.equal(parseReleaseTagSha("v1.2.0"), "");
    assert.equal(parseReleaseTagSha("android-abc"), "");
    assert.equal(parseReleaseTagSha(`android-${SHA_A}-x`), "");
    assert.equal(parseReleaseTagSha(undefined), "");
    assert.equal(parseReleaseTagSha(42), "");
  });

  it("normalizes the embedded build sha", () => {
    assert.equal(normalizeBuildSha(SHA_A), SHA_A);
    assert.equal(normalizeBuildSha(" 6CE9DF4 "), "6ce9df4");
    assert.equal(normalizeBuildSha(""), "");
    assert.equal(normalizeBuildSha(undefined), "");
    assert.equal(normalizeBuildSha("dev"), "");
    assert.equal(normalizeBuildSha("6ce9"), "");
    assert.equal(shortBuild(SHA_A), "6ce9df4");
  });

  it("parses the releases/latest json", () => {
    const release = parseLatestRelease({
      tag_name: `android-${SHA_B}`,
      published_at: "2026-12-02T13:21:42Z",
    });
    assert.deepEqual(release, {
      tag: `android-${SHA_B}`,
      sha: SHA_B,
      publishedAt: "2026-12-02T13:21:42Z",
    });
    assert.equal(parseLatestRelease({ tag_name: `android-${SHA_B}` })?.publishedAt, null);
    assert.equal(parseLatestRelease({ tag_name: `android-${SHA_B}`, published_at: "x" })?.publishedAt, null);
    assert.equal(parseLatestRelease({ tag_name: "v2" }), null);
    assert.equal(parseLatestRelease({ message: "API rate limit exceeded" }), null);
    assert.equal(parseLatestRelease(null), null);
    assert.equal(parseLatestRelease("x"), null);
  });
});

describe("isUpdateAvailable", () => {
  it("is true only when both are known and differ", () => {
    assert.equal(isUpdateAvailable(SHA_A, SHA_B), true);
    assert.equal(isUpdateAvailable(SHA_A, SHA_A), false);
    assert.equal(isUpdateAvailable("6ce9df4", SHA_A), false);
    assert.equal(isUpdateAvailable(SHA_A, "6ce9df4"), false);
    assert.equal(isUpdateAvailable("6ce9df4", SHA_B), true);
  });

  it("never prompts when a sha is missing (dev build / odd tag)", () => {
    assert.equal(isUpdateAvailable("", SHA_B), false);
    assert.equal(isUpdateAvailable(SHA_A, ""), false);
    assert.equal(isUpdateAvailable("", ""), false);
  });
});

describe("24 hour rules", () => {
  const now = 1_800_000_000_000;

  it("check is due after 24 h, never, or when the clock moved back", () => {
    assert.equal(isCheckDue(null, now), true);
    assert.equal(isCheckDue(0, now), true);
    assert.equal(isCheckDue(now - 23 * HOUR, now), false);
    assert.equal(isCheckDue(now - APP_UPDATE_CHECK_INTERVAL_MS, now), true);
    assert.equal(isCheckDue(now + HOUR, now), true);
  });

  it("«מאוחר יותר» hides for 24 h", () => {
    const until = snoozeUntil(now);
    assert.equal(until - now, APP_UPDATE_SNOOZE_MS);
    assert.equal(isSnoozed(until, now + 23 * HOUR), true);
    assert.equal(isSnoozed(until, now + 24 * HOUR), false);
    assert.equal(isSnoozed(null, now), false);
  });

  it("ignores a snooze that is impossibly far ahead (bad clock)", () => {
    assert.equal(isSnoozed(now + 400 * HOUR, now), false);
  });

  it("auto check needs a build sha, no snooze and a due check", () => {
    const base = { installedSha: SHA_A, lastCheckAt: null, snoozedUntil: null, now };
    assert.equal(shouldRunAutoCheck(base), true);
    assert.equal(shouldRunAutoCheck({ ...base, installedSha: "" }), false);
    assert.equal(shouldRunAutoCheck({ ...base, lastCheckAt: now - HOUR }), false);
    assert.equal(shouldRunAutoCheck({ ...base, snoozedUntil: now + HOUR }), false);
    assert.equal(shouldRunAutoCheck({ ...base, lastCheckAt: now - 25 * HOUR }), true);
  });
});

describe("formatPublished", () => {
  const local = (y: number, m: number, d: number, h: number, min: number) =>
    new Date(y, m - 1, d, h, min).getTime();

  it("says today / yesterday / date, in the phone's local time", () => {
    const now = local(2026, 12, 2, 18, 0);
    const iso = (ms: number) => new Date(ms).toISOString();
    assert.equal(formatPublished(iso(local(2026, 12, 2, 15, 21)), now), "היום 15:21");
    assert.equal(formatPublished(iso(local(2026, 12, 1, 9, 5)), now), "אתמול 09:05");
    assert.equal(formatPublished(iso(local(2026, 11, 28, 7, 0)), now), "28/11 07:00");
  });

  it("is empty for a missing or bad date", () => {
    assert.equal(formatPublished(null, 1), "");
    assert.equal(formatPublished("nope", 1), "");
  });
});
