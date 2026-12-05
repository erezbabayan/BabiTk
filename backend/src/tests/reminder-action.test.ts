import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  deriveReminderActionKey,
  REMINDER_ACTION_TOKEN_TTL_SECONDS,
  signReminderActionToken,
  verifyReminderActionToken,
} from "../../../supabase/functions/_shared/reminder-action-token.ts";
import { handleReminderAction, reminderDonePatch } from "../../../supabase/functions/_shared/reminder-action.ts";
import {
  buildItemReminderPushMessages,
  REMINDER_CATEGORY_NOTE,
  REMINDER_CATEGORY_TASK,
} from "../../../supabase/functions/_shared/expo-push.ts";
import {
  buildReminderDonePatch,
  headlessReminderFromTaskPayload,
} from "../../../mobile/src/lib/reminder-notification-actions.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SERVER_SECRET = "test-service-role-key-not-real-0123456789";
const USER = "bf7471b3-1864-44c5-aeb7-3e168571d5b4";
const OTHER_USER = "00000000-0000-4000-8000-000000000001";
const ITEM = "20bda073-ce97-4b2e-98ca-486635210fda";
const OTHER_ITEM = "163d9326-70b3-4334-96dd-609faa557f8c";
const NOW = 1_764_770_000; // 2025-12-03-ish, seconds
const TOKEN_PUSH = "ExponentPushToken[abc]";

async function token(overrides: Partial<{ userId: string; itemId: string; exp: number }> = {}) {
  const key = await deriveReminderActionKey(SERVER_SECRET);
  return signReminderActionToken(key, {
    action: "done",
    userId: overrides.userId ?? USER,
    itemId: overrides.itemId ?? ITEM,
    expiresAtSeconds: overrides.exp ?? NOW + REMINDER_ACTION_TOKEN_TTL_SECONDS,
  });
}

function req(body: unknown, method = "POST"): Request {
  return new Request("https://x/functions/v1/reminder-action", {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

describe("reminder action token (sign/verify)", () => {
  it("valid token verifies and is bound to user + item", async () => {
    const key = await deriveReminderActionKey(SERVER_SECRET);
    const t = await token();
    assert.match(t, /^v1\.[0-9a-f-]{36}\.\d+\.[A-Za-z0-9_-]+$/);
    assert.ok(!t.includes(SERVER_SECRET));
    const check = await verifyReminderActionToken(key, t, { action: "done", itemId: ITEM }, NOW);
    assert.deepEqual(check, { ok: true, userId: USER, itemId: ITEM, exp: NOW + REMINDER_ACTION_TOKEN_TTL_SECONDS });
  });

  it("rejects a tampered signature, user or expiry", async () => {
    const key = await deriveReminderActionKey(SERVER_SECRET);
    const t = await token();
    const [v, u, exp, sig = ""] = t.split(".");
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    for (const bad of [
      `${v}.${u}.${exp}.${flipped}`,
      `${v}.${OTHER_USER}.${exp}.${sig}`,
      `${v}.${u}.${Number(exp) + 1}.${sig}`,
    ]) {
      const check = await verifyReminderActionToken(key, bad, { action: "done", itemId: ITEM }, NOW);
      assert.deepEqual(check, { ok: false, reason: "bad_signature" });
    }
  });

  it("rejects a token for another item", async () => {
    const key = await deriveReminderActionKey(SERVER_SECRET);
    const check = await verifyReminderActionToken(key, await token(), { action: "done", itemId: OTHER_ITEM }, NOW);
    assert.deepEqual(check, { ok: false, reason: "bad_signature" });
  });

  it("rejects an expired token", async () => {
    const key = await deriveReminderActionKey(SERVER_SECRET);
    const check = await verifyReminderActionToken(key, await token({ exp: NOW - 1 }), { action: "done", itemId: ITEM }, NOW);
    assert.deepEqual(check, { ok: false, reason: "expired" });
  });

  it("rejects a token signed with another server secret", async () => {
    const otherKey = await deriveReminderActionKey("another-secret-0123456789abcdef");
    const check = await verifyReminderActionToken(otherKey, await token(), { action: "done", itemId: ITEM }, NOW);
    assert.deepEqual(check, { ok: false, reason: "bad_signature" });
  });

  it("rejects malformed input", async () => {
    const key = await deriveReminderActionKey(SERVER_SECRET);
    for (const bad of [undefined, 42, "", "v1.x.y", "v2.a.b.c", `v1.${USER}.notanumber.sig`, "x".repeat(600)]) {
      const check = await verifyReminderActionToken(key, bad, { action: "done", itemId: ITEM }, NOW);
      assert.deepEqual(check, { ok: false, reason: "malformed" });
    }
    const badItem = await verifyReminderActionToken(key, await token(), { action: "done", itemId: "nope" }, NOW);
    assert.equal(badItem.ok, false);
  });

  it("refuses to derive a key from a missing secret (fail closed)", async () => {
    await assert.rejects(() => deriveReminderActionKey(""));
  });
});

describe("reminder-action handler", () => {
  async function deps(changed = 1) {
    const calls: Array<{ userId: string; itemId: string; nowIso: string }> = [];
    return {
      calls,
      deps: {
        key: await deriveReminderActionKey(SERVER_SECRET),
        now: () => new Date(NOW * 1000),
        completeOpenTask: async (args: { userId: string; itemId: string; nowIso: string }) => {
          calls.push(args);
          return changed;
        },
      },
    };
  }

  it("completes the token's item for the token's user", async () => {
    const { calls, deps: d } = await deps(1);
    const res = await handleReminderAction(req({ action: "done", itemId: ITEM, token: await token() }), d);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, result: "completed" });
    assert.deepEqual(calls, [{ userId: USER, itemId: ITEM, nowIso: new Date(NOW * 1000).toISOString() }]);
  });

  it("is idempotent: already done / deleted / missing is a success", async () => {
    const { deps: d } = await deps(0);
    const res = await handleReminderAction(req({ action: "done", itemId: ITEM, token: await token() }), d);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, result: "already_done" });
  });

  it("rejects expired, tampered, wrong-item tokens without writing", async () => {
    const { calls, deps: d } = await deps(1);
    const expired = await handleReminderAction(req({ action: "done", itemId: ITEM, token: await token({ exp: NOW - 5 }) }), d);
    assert.equal(expired.status, 401);
    const wrongItem = await handleReminderAction(req({ action: "done", itemId: OTHER_ITEM, token: await token() }), d);
    assert.equal(wrongItem.status, 401);
    const missing = await handleReminderAction(req({ action: "done", itemId: ITEM }), d);
    assert.equal(missing.status, 400);
    assert.equal(calls.length, 0);
  });

  it("only POST + action done; fails closed without a key", async () => {
    const { deps: d } = await deps(1);
    assert.equal((await handleReminderAction(req(null, "GET"), d)).status, 405);
    assert.equal((await handleReminderAction(req({ action: "snooze", itemId: ITEM, token: await token() }), d)).status, 400);
    assert.equal((await handleReminderAction(req({ action: "done", itemId: ITEM, token: await token() }), { ...d, key: null })).status, 503);
  });

  it("writes the same completion fields as the app's «בוצע»", () => {
    const now = new Date(NOW * 1000);
    assert.deepEqual(reminderDonePatch(now.toISOString()), buildReminderDonePatch(now));
  });
});

describe("reminder push carries the signed «בוצע» token", () => {
  it("headless task reminders include doneToken; the app keeps it on the local notification", async () => {
    const t = await token();
    const [message] = buildItemReminderPushMessages(
      [TOKEN_PUSH],
      { id: ITEM, title: "לאסוף משלוח", notifyAt: "2026-12-03T13:00:00.000Z", isActionable: true, doneToken: t },
      { headlessTokens: new Set([TOKEN_PUSH]) },
    );
    const data = (message as { data: Record<string, unknown> }).data;
    assert.equal(data.categoryId, REMINDER_CATEGORY_TASK);
    assert.equal(data.doneToken, t);
    const reminder = headlessReminderFromTaskPayload({ data: { dataString: JSON.stringify(data) } });
    assert.equal(reminder?.data.doneToken, t);
    assert.equal(reminder?.data.itemId, ITEM);
  });

  it("notes, classic pushes and missing tokens carry no doneToken (old path stays)", async () => {
    const t = await token();
    const [note] = buildItemReminderPushMessages(
      [TOKEN_PUSH],
      { id: ITEM, title: "פתק", notifyAt: "2026-12-03T13:00:00.000Z", isActionable: false, doneToken: t },
      { headlessTokens: new Set([TOKEN_PUSH]) },
    );
    assert.equal((note as { data: Record<string, unknown> }).data.categoryId, REMINDER_CATEGORY_NOTE);
    assert.equal("doneToken" in (note as { data: Record<string, unknown> }).data, false);
    const [classic] = buildItemReminderPushMessages([TOKEN_PUSH], {
      id: ITEM, title: "x", notifyAt: "2026-12-03T13:00:00.000Z", doneToken: t,
    });
    assert.equal("doneToken" in (classic as { data: Record<string, unknown> }).data, false);
    const [plain] = buildItemReminderPushMessages(
      [TOKEN_PUSH],
      { id: ITEM, title: "x", notifyAt: "2026-12-03T13:00:00.000Z" },
      { headlessTokens: new Set([TOKEN_PUSH]) },
    );
    assert.equal("doneToken" in (plain as { data: Record<string, unknown> }).data, false);
    const old = headlessReminderFromTaskPayload({ data: { dataString: JSON.stringify((plain as { data: unknown }).data) } });
    assert.deepEqual(Object.keys(old?.data ?? {}).sort(), ["fireAt", "itemId", "source"]);
  });
});

describe("reminder-action wiring", () => {
  it("function is deployed without JWT check (signed token is the auth) and listed in config.toml", () => {
    const config = readFileSync(path.join(root, "supabase/config.toml"), "utf8");
    assert.match(config, /\[functions\.reminder-action\]\s*\nverify_jwt = false/);
    const workflow = readFileSync(path.join(root, ".github/workflows/deploy-supabase-functions.yml"), "utf8");
    const deployLine = /supabase functions deploy reminder-action [^\n]*--no-verify-jwt/;
    assert.match(workflow, deployLine);
    // Function deploys before the reminder sender starts putting tokens in pushes.
    assert.ok(workflow.indexOf("deploy reminder-action") < workflow.indexOf("deploy whatsapp-send-reminders"));
  });

  it("the sender signs with the service role key, the function verifies with the same derivation", () => {
    const sender = readFileSync(path.join(root, "supabase/functions/whatsapp-send-reminders/index.ts"), "utf8");
    const fn = readFileSync(path.join(root, "supabase/functions/reminder-action/index.ts"), "utf8");
    assert.match(sender, /deriveReminderActionKey\(SERVICE_ROLE\)/);
    assert.match(fn, /deriveReminderActionKey\(SERVICE_ROLE\)/);
    assert.match(fn, /\.eq\("user_id", userId\)/);
    assert.match(fn, /\.eq\("is_actionable", true\)/);
    assert.doesNotMatch(fn, /console\.(log|error|warn)\([^)]*token/i);
  });
});
