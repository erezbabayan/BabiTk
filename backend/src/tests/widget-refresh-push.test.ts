import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildWidgetRefreshPushMessages,
  headlessPushTokens,
  PUSH_FORMAT_HEADLESS,
  PUSH_FORMAT_HEADLESS_WIDGET,
  widgetRefreshPushTokens,
} from "../../../supabase/functions/_shared/expo-push.ts";
import { handleWidgetRefreshPush } from "../../../supabase/functions/_shared/widget-refresh-push.ts";
import { isWidgetRefreshPushPayload } from "../../../mobile/src/widget/widget-push.ts";
import { headlessReminderFromTaskPayload } from "../../../mobile/src/lib/reminder-notification-actions.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SECRET = "s".repeat(32);
const USER = "bf7471b3-1864-44c5-aeb7-3e168571d5b4";
const V2 = "ExponentPushToken[v2]";
const V1 = "ExponentPushToken[v1]";

function req(body: unknown, auth = `Bearer ${SECRET}`, method = "POST"): Request {
  return new Request("https://x/functions/v1/widget-refresh-push", {
    method,
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

function deps(rows: unknown[] = [], sent: unknown[][] = []) {
  return {
    secrets: [SECRET],
    loadTokenRows: async () => rows,
    send: async (messages: readonly unknown[]) => {
      sent.push([...messages]);
      return { delivered: messages.length, invalidTokens: [] };
    },
  };
}

describe("widget refresh push: token selection", () => {
  it("only headless_v2 Android tokens get the widget push", () => {
    const tokens = widgetRefreshPushTokens([
      { token: V2, push_format: PUSH_FORMAT_HEADLESS_WIDGET, platform: "android" },
      { token: V1, push_format: PUSH_FORMAT_HEADLESS, platform: "android" },
      { token: "ExponentPushToken[old]", push_format: null, platform: "android" },
      { token: "ExponentPushToken[ios]", push_format: PUSH_FORMAT_HEADLESS_WIDGET, platform: "ios" },
      { token: V2, push_format: PUSH_FORMAT_HEADLESS_WIDGET, platform: "android" },
    ]);
    assert.deepEqual(tokens, [V2]);
  });

  it("reminders keep going headless for both v1 and v2 builds", () => {
    const set = headlessPushTokens([
      { token: V1, push_format: PUSH_FORMAT_HEADLESS },
      { token: V2, push_format: PUSH_FORMAT_HEADLESS_WIDGET },
      { token: "ExponentPushToken[old]", push_format: null },
    ]);
    assert.deepEqual([...set].sort(), [V1, V2].sort());
  });
});

describe("widget refresh push: message", () => {
  it("is data-only, normal priority, no item content", () => {
    const [m] = buildWidgetRefreshPushMessages([V2, V2]);
    assert.deepEqual(m, {
      to: V2,
      priority: "normal",
      _contentAvailable: true,
      data: { source: "server_push", kind: "widget_refresh" },
    });
    assert.equal(buildWidgetRefreshPushMessages([V2, V2]).length, 1);
    assert.equal("title" in (m as object), false);
  });

  it("the phone recognises it, and the reminder parser ignores it", () => {
    const [m] = buildWidgetRefreshPushMessages([V2]);
    const payload = { notification: null, data: { dataString: JSON.stringify(m?.data) } };
    assert.equal(isWidgetRefreshPushPayload(payload), true);
    assert.equal(headlessReminderFromTaskPayload(payload), null);
  });
});

describe("widget refresh push: handler", () => {
  it("rejects wrong method, missing config and wrong secret", async () => {
    assert.equal((await handleWidgetRefreshPush(req(null, "", "GET"), deps())).status, 405);
    assert.equal((await handleWidgetRefreshPush(req({ user_id: USER }), { ...deps(), secrets: [""] })).status, 503);
    assert.equal((await handleWidgetRefreshPush(req({ user_id: USER }, "Bearer nope"), deps())).status, 401);
    assert.equal((await handleWidgetRefreshPush(req({ user_id: USER }, ""), deps())).status, 401);
  });

  it("validates user_id", async () => {
    assert.equal((await handleWidgetRefreshPush(req({ user_id: "x" }), deps())).status, 400);
    assert.equal((await handleWidgetRefreshPush(req({}), deps())).status, 400);
  });

  it("sends nothing when the user has no v2 device", async () => {
    const sent: unknown[][] = [];
    const res = await handleWidgetRefreshPush(
      req({ user_id: USER }),
      deps([{ token: V1, push_format: PUSH_FORMAT_HEADLESS, platform: "android" }], sent),
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, sent: 0 });
    assert.equal(sent.length, 0);
  });

  it("sends one silent push per v2 device", async () => {
    const sent: unknown[][] = [];
    const res = await handleWidgetRefreshPush(
      req({ user_id: USER }),
      deps([{ token: V2, push_format: PUSH_FORMAT_HEADLESS_WIDGET, platform: "android" }], sent),
    );
    assert.deepEqual(await res.json(), { ok: true, sent: 1 });
    assert.equal(sent.length, 1);
    assert.equal((sent[0]?.[0] as { to: string }).to, V2);
  });
});

describe("widget refresh push: wiring", () => {
  const migration = readFileSync(
    path.join(root, "supabase/migrations/20261201090000_widget_refresh_push.sql"),
    "utf8",
  );

  it("trigger is fail-open, throttled, v2-only and reads the secret from vault", () => {
    assert.match(migration, /exception when others then/);
    assert.match(migration, /push_format = 'headless_v2'/);
    assert.match(migration, /interval '2 seconds'/);
    assert.match(migration, /vault\.decrypted_secrets/);
    assert.match(migration, /functions\/v1\/widget-refresh-push/);
    assert.doesNotMatch(migration, /Bearer [A-Za-z0-9]{16,}/);
  });

  it("metadata-only updates (reminder stamps) do not fire", () => {
    const when = migration.slice(migration.indexOf("after update on public.mindtasker_items"));
    assert.doesNotMatch(when.split("execute function")[0] ?? "", /metadata/);
  });

  it("function is deployed without JWT check and listed in config.toml", () => {
    const workflow = readFileSync(path.join(root, ".github/workflows/deploy-supabase-functions.yml"), "utf8");
    assert.match(workflow, /functions deploy widget-refresh-push [^\n]*--no-verify-jwt/);
    const config = readFileSync(path.join(root, "supabase/config.toml"), "utf8");
    assert.match(config, /\[functions\.widget-refresh-push\]\nverify_jwt = false/);
  });
});
