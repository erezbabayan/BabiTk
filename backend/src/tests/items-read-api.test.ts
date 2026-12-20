import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  handleItemsReadApi,
  type ItemsReadApiStore,
  type ReadApiItem,
  type StoredMindtaskerItemRow,
} from "../../../supabase/functions/_shared/items-read-api.ts";
import {
  PAT_RATE_LIMIT_MAX_PER_WINDOW,
  PAT_SCOPE_READ_ITEMS,
  PAT_TOKEN_PREFIX,
  handlePatManagementAction,
  sha256Hex,
  type PatManagementStore,
  type PersonalAccessTokenAuthRecord,
  type PersonalAccessTokenMetadata,
} from "../../../supabase/functions/_shared/personal-access-tokens.ts";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ITEM_A1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ITEM_A2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const ITEM_A3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const ITEM_A4 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
const ITEM_A5 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
const ITEM_A6 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6";
const ITEM_A7 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7";
const ITEM_A8 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8";
const ITEM_A9 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9";
const ITEM_B1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";

const TOKEN_A_PLAIN = "babitk_ro_test_user_a_synthetic_0001";
const TOKEN_B_PLAIN = "babitk_ro_test_user_b_synthetic_0002";
const TOKEN_REVOKED_PLAIN = "babitk_ro_test_revoked_synthetic_0003";
const TOKEN_EXPIRED_PLAIN = "babitk_ro_test_expired_synthetic_0004";

const BASE_URL = "https://ghibfuinantybqidwadj.supabase.co/functions/v1/items-read-api";

interface HarnessOptions {
  items?: StoredMindtaskerItemRow[];
  now?: Date;
}

async function createHarness(options: HarnessOptions = {}) {
  const hashA = await sha256Hex(TOKEN_A_PLAIN);
  const hashB = await sha256Hex(TOKEN_B_PLAIN);
  const hashRevoked = await sha256Hex(TOKEN_REVOKED_PLAIN);
  const hashExpired = await sha256Hex(TOKEN_EXPIRED_PLAIN);

  const tokens = new Map<string, PersonalAccessTokenAuthRecord>([
    [
      hashA,
      {
        id: "tok-a",
        userId: USER_A,
        scope: PAT_SCOPE_READ_ITEMS,
        expiresAt: null,
        revokedAt: null,
        requestTimestamps: [],
      },
    ],
    [
      hashB,
      {
        id: "tok-b",
        userId: USER_B,
        scope: PAT_SCOPE_READ_ITEMS,
        expiresAt: null,
        revokedAt: null,
        requestTimestamps: [],
      },
    ],
    [
      hashRevoked,
      {
        id: "tok-rev",
        userId: USER_A,
        scope: PAT_SCOPE_READ_ITEMS,
        expiresAt: null,
        revokedAt: "2026-12-19T00:00:00.000Z",
        requestTimestamps: [],
      },
    ],
    [
      hashExpired,
      {
        id: "tok-exp",
        userId: USER_A,
        scope: PAT_SCOPE_READ_ITEMS,
        expiresAt: "2026-12-19T00:00:00.000Z",
        revokedAt: null,
        requestTimestamps: [],
      },
    ],
  ]);

  const items = options.items ?? [];
  const lastUsedByToken = new Map<string, string>();

  const store: ItemsReadApiStore = {
    async findTokenByHash(hash) {
      return tokens.get(hash) ?? null;
    },
    async saveTokenUsage(tokenId, timestamps, lastUsedAt) {
      for (const rec of tokens.values()) {
        if (rec.id === tokenId) {
          rec.requestTimestamps = timestamps;
          lastUsedByToken.set(tokenId, lastUsedAt);
        }
      }
    },
    async listUserItems(userId) {
      return items.filter((item) => item.user_id === userId && item.deleted_at === null);
    },
    async getUserItemById(userId, itemId) {
      return (
        items.find(
          (item) => item.user_id === userId && item.id === itemId && item.deleted_at === null,
        ) ?? null
      );
    },
  };

  const now = options.now ?? new Date("2026-12-20T06:00:00.000Z");

  async function call(pathAndQuery: string, init?: RequestInit) {
    const req = new Request(`${BASE_URL}${pathAndQuery}`, init);
    const res = await handleItemsReadApi(req, store, now);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (res.status === 204 ? null : await res.json()) as any;
    return { status: res.status, headers: res.headers, body };
  }

  return { call, tokens, lastUsedByToken };
}

function makeItem(overrides: Partial<StoredMindtaskerItemRow> & { id: string }): StoredMindtaskerItemRow {
  return {
    user_id: USER_A,
    title: "משימה לדוגמה",
    content: "",
    is_actionable: true,
    status: "pending",
    due_date: null,
    completed_at: null,
    calendar_event_id: null,
    tags: [],
    metadata: null,
    created_at: "2026-12-01T08:00:00.000Z",
    updated_at: "2026-12-19T08:00:00.000Z",
    deleted_at: null,
    ...overrides,
  };
}

describe("items-read-api", () => {
  it("serves GET /health without auth and without user data", async () => {
    const { call } = await createHarness();
    const res = await call("/health");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      ok: true,
      service: "babitk-items-read-api",
      version: "v1",
    });
  });

  it("rejects missing, malformed, wrong, revoked, and expired tokens with 401 and no data", async () => {
    const { call } = await createHarness({
      items: [makeItem({ id: ITEM_A1, due_date: "2026-12-20T07:00:00.000Z" })],
    });

    const cases: Array<Record<string, string> | undefined> = [
      undefined,
      { Authorization: "Basic dXNlcjpwYXNz" },
      { Authorization: "Bearer short" },
      { Authorization: "Bearer babitk_ro_wrong_token_value_123456" },
      { Authorization: `Bearer ${TOKEN_REVOKED_PLAIN}` },
      { Authorization: `Bearer ${TOKEN_EXPIRED_PLAIN}` },
    ];

    for (const headers of cases) {
      const res = await call("/v1/items?date=2026-12-20", { headers });
      assert.equal(res.status, 401);
      assert.equal(res.body.ok, false);
      assert.equal(res.body.items, undefined);
      assert.equal(res.body.item, undefined);
    }
  });

  it("rejects all mutating HTTP methods (POST/PUT/PATCH/DELETE) with 405", async () => {
    const { call } = await createHarness();
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await call("/v1/items?date=2026-12-20", {
        method,
        headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
      });
      assert.equal(res.status, 405);
      assert.equal(res.body.error, "method_not_allowed");
      assert.equal(res.headers.get("Allow"), "GET, OPTIONS");
    }
  });

  it("enforces strict cross-user isolation on list, overdue, and direct /v1/items/{id}", async () => {
    const { call } = await createHarness({
      items: [
        makeItem({
          id: ITEM_A1,
          user_id: USER_A,
          title: "משימה של א",
          due_date: "2026-12-18T07:00:00.000Z",
        }),
        makeItem({
          id: ITEM_B1,
          user_id: USER_B,
          title: "סוד של ב",
          due_date: "2026-12-18T07:00:00.000Z",
        }),
      ],
    });

    const listA = await call("/v1/items?date=2026-12-18&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(listA.status, 200);
    assert.equal(listA.body.count, 1);
    assert.equal(listA.body.items[0].id, ITEM_A1);

    const overdueA = await call("/v1/items/overdue?before=2026-12-20&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(overdueA.status, 200);
    assert.equal(overdueA.body.count, 1);
    assert.equal(overdueA.body.items[0].id, ITEM_A1);

    // User A cannot read User B's item directly by ID.
    const directBAsA = await call(`/v1/items/${ITEM_B1}`, {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(directBAsA.status, 404);
    assert.equal(directBAsA.body.item, undefined);

    // User B can read their own item.
    const directBAsB = await call(`/v1/items/${ITEM_B1}`, {
      headers: { Authorization: `Bearer ${TOKEN_B_PLAIN}` },
    });
    assert.equal(directBAsB.status, 200);
    assert.equal(directBAsB.body.item.id, ITEM_B1);
  });

  it("expands weekday recurring tasks on target Sun-Thu date even when stored due points to next occurrence, and skips Fri/Sat", async () => {
    // 2026-12-20 is Sunday; stored due_date already rolled forward to Monday 2026-12-21 09:00 IST (+02:00 -> 07:00Z)
    const { call } = await createHarness({
      items: [
        makeItem({
          id: ITEM_A1,
          title: "בדיקת בוקר יומית",
          due_date: "2026-12-21T07:00:00.000Z",
          metadata: { reminder_recurrence: "weekdays" },
        }),
      ],
    });

    // Sunday 2026-12-20 (Israeli weekday) -> appears as recurring instance
    const sunRes = await call("/v1/items?date=2026-12-20&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(sunRes.status, 200);
    assert.equal(sunRes.body.count, 1);
    const item: ReadApiItem = sunRes.body.items[0];
    assert.equal(item.id, ITEM_A1);
    assert.equal(item.due_at, "2026-12-20T09:00:00+02:00");
    assert.equal(item.due_date, "2026-12-20");
    assert.equal(item.due_time, "09:00");
    assert.equal(item.recurrence.rule, "weekdays");
    assert.equal(item.recurrence.is_recurring_instance, true);
    assert.equal(item.recurrence.occurrence_date, "2026-12-20");
    assert.equal(item.recurrence.next_due_at, "2026-12-21T09:00:00+02:00");

    // Friday 2026-12-25 and Saturday 2026-12-26 -> NOT Israeli weekdays
    const friRes = await call("/v1/items?date=2026-12-25&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(friRes.body.count, 0);

    const satRes = await call("/v1/items?date=2026-12-26&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(satRes.body.count, 0);
  });

  it("includes dated notebook items marked as notebook, and excludes completed/archived/deleted by default", async () => {
    const { call } = await createHarness({
      items: [
        makeItem({
          id: ITEM_A1,
          title: "הערת מחברת מתוארכת",
          status: "inbox",
          is_actionable: false,
          due_date: "2026-12-20T08:30:00.000Z",
        }),
        makeItem({
          id: ITEM_A2,
          title: "משימה שהושלמה",
          status: "completed",
          completed_at: "2026-12-20T05:00:00.000Z",
          due_date: "2026-12-20T07:00:00.000Z",
        }),
        makeItem({
          id: ITEM_A3,
          title: "משימה בארכיון",
          status: "snoozed_archive",
          due_date: "2026-12-20T07:00:00.000Z",
        }),
        makeItem({
          id: ITEM_A4,
          title: "משימה שנמחקה",
          status: "pending",
          deleted_at: "2026-12-19T12:00:00.000Z",
          due_date: "2026-12-20T07:00:00.000Z",
        }),
      ],
    });

    const defaultRes = await call("/v1/items?date=2026-12-20&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(defaultRes.status, 200);
    assert.equal(defaultRes.body.count, 1);
    assert.equal(defaultRes.body.items[0].id, ITEM_A1);
    assert.equal(defaultRes.body.items[0].column, "notebook");
    assert.equal(defaultRes.body.items[0].is_dated_notebook_item, true);

    const optInRes = await call(
      "/v1/items?date=2026-12-20&timezone=Asia/Jerusalem&include_completed=true&include_archived=true",
      { headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` } },
    );
    assert.equal(optInRes.status, 200);
    // Deleted item is still excluded even with opt-in flags.
    assert.equal(optInRes.body.count, 3);
    assert.deepEqual(
      optInRes.body.items.map((i: ReadApiItem) => i.id).sort(),
      [ITEM_A1, ITEM_A2, ITEM_A3].sort(),
    );
  });

  it("overdue excludes before date itself, non-tasks, archived, completed, deleted, and sorts oldest to newest", async () => {
    const { call } = await createHarness({
      items: [
        makeItem({ id: ITEM_A1, title: "ישנה מאוד", due_date: "2026-12-10T07:00:00.000Z" }),
        makeItem({ id: ITEM_A2, title: "מאתמול", due_date: "2026-12-19T19:00:00.000Z" }),
        makeItem({ id: ITEM_A3, title: "של היום (לא overdue)", due_date: "2026-12-20T07:00:00.000Z" }),
        makeItem({ id: ITEM_A4, title: "מחברת ישנה", status: "inbox", due_date: "2026-12-15T07:00:00.000Z" }),
        makeItem({ id: ITEM_A5, title: "ידע ישן", status: "pending", is_actionable: false, due_date: "2026-12-15T07:00:00.000Z" }),
        makeItem({ id: ITEM_A6, title: "ארכיון ישן", status: "snoozed_archive", due_date: "2026-12-15T07:00:00.000Z" }),
        makeItem({ id: ITEM_A7, title: "הושלמה", status: "completed", completed_at: "2026-12-16T07:00:00.000Z", due_date: "2026-12-15T07:00:00.000Z" }),
        makeItem({ id: ITEM_A8, title: "נמחקה", deleted_at: "2026-12-16T07:00:00.000Z", due_date: "2026-12-15T07:00:00.000Z" }),
      ],
    });

    const res = await call("/v1/items/overdue?before=2026-12-20&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.count, 2);
    assert.equal(res.body.items.length, 2);
    assert.deepEqual(
      res.body.items.map((i: ReadApiItem) => i.id),
      [ITEM_A1, ITEM_A2],
    );
  });

  it("returns Hebrew content, exact tags, and ordered checklist verbatim without rewording", async () => {
    const hebrewContent = "שורה ראשונה בעברית — בלי שינוי ניסוח!\nשורה שנייה עם מספרים 09:00 ו־1.";
    const { call } = await createHarness({
      items: [
        makeItem({
          id: ITEM_A1,
          title: "קניות לשבת אצל הירקן",
          content: hebrewContent,
          tags: ["בית", "דחוף-מאוד"],
          calendar_event_id: "gcal_evt_123",
          due_date: "2026-12-20T07:00:00.000Z",
          metadata: {
            priority: true,
            checklist: [
              { id: "c1", text: "עגבניות שרי", done: true },
              { id: "c2", text: "מלפפונים", done: false },
              { id: "c3", text: "חלה לשבת", done: false },
            ],
          },
        }),
      ],
    });

    const res = await call(`/v1/items/${ITEM_A1}?timezone=Asia/Jerusalem`, {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(res.status, 200);
    const item: ReadApiItem = res.body.item;
    assert.equal(item.title, "קניות לשבת אצל הירקן");
    assert.equal(item.content, hebrewContent);
    assert.deepEqual(item.tags, ["בית", "דחוף-מאוד"]);
    assert.equal(item.priority, "high");
    assert.equal(item.google_calendar_event_id, "gcal_evt_123");
    assert.deepEqual(item.checklist, [
      { id: "c1", text: "עגבניות שרי", done: true, position: 0 },
      { id: "c2", text: "מלפפונים", done: false, position: 1 },
      { id: "c3", text: "חלה לשבת", done: false, position: 2 },
    ]);
  });

  it("handles Asia/Jerusalem timezone boundaries and DST transitions accurately", async () => {
    // 1. Late-night UTC boundary: 2026-12-19T22:30:00Z is 2026-12-20 00:30+02:00 in Jerusalem!
    // 2. Recurring task stored in winter (2026-03-20T07:00:00Z = 09:00+02:00) expanded into summer DST (2026-04-05 -> 09:00+03:00!)
    const { call } = await createHarness({
      items: [
        makeItem({
          id: ITEM_A1,
          title: "משימת חצות בירושלים",
          due_date: "2026-12-19T22:30:00.000Z",
        }),
        makeItem({
          id: ITEM_A2,
          title: "משימה קבועה בבוקר",
          due_date: "2026-03-20T07:00:00.000Z", // 09:00+02:00 IST
          metadata: { reminder_recurrence: "daily" },
        }),
      ],
    });

    const boundaryRes = await call("/v1/items?date=2026-12-20&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    const midnightItem = boundaryRes.body.items.find((i: ReadApiItem) => i.id === ITEM_A1);
    assert.ok(midnightItem);
    assert.equal(midnightItem.due_at, "2026-12-20T00:30:00+02:00");
    assert.equal(midnightItem.due_date, "2026-12-20");
    assert.equal(midnightItem.due_time, "00:30");

    // In Israel summer DST (April 2026 is UTC+3), the daily 09:00 task must stay 09:00+03:00!
    const dstRes = await call("/v1/items?date=2026-04-05&timezone=Asia/Jerusalem", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(dstRes.status, 200);
    assert.equal(dstRes.body.count, 1);
    const dstItem: ReadApiItem = dstRes.body.items[0];
    assert.equal(dstItem.due_at, "2026-04-05T09:00:00+03:00");
    assert.equal(dstItem.due_time, "09:00");
    assert.equal(dstItem.due_interpretation.utc_offset, "+02:00");
  });

  it("supports cursor pagination with exact counts matching returned array length", async () => {
    const { call } = await createHarness({
      items: [
        makeItem({ id: ITEM_A1, due_date: "2026-12-20T06:00:00.000Z" }),
        makeItem({ id: ITEM_A2, due_date: "2026-12-20T07:00:00.000Z" }),
        makeItem({ id: ITEM_A3, due_date: "2026-12-20T08:00:00.000Z" }),
      ],
    });

    const page1 = await call("/v1/items?date=2026-12-20&limit=2", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(page1.status, 200);
    assert.equal(page1.body.count, 2);
    assert.equal(page1.body.items.length, 2);
    assert.equal(page1.body.total_count, 3);
    assert.ok(typeof page1.body.next_cursor === "string");

    const page2 = await call(`/v1/items?date=2026-12-20&limit=2&cursor=${page1.body.next_cursor}`, {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(page2.status, 200);
    assert.equal(page2.body.count, 1);
    assert.equal(page2.body.items.length, 1);
    assert.equal(page2.body.next_cursor, null);
  });

  it("enforces per-token rate limiting (429 with Retry-After)", async () => {
    const { call } = await createHarness();
    for (let i = 0; i < PAT_RATE_LIMIT_MAX_PER_WINDOW; i += 1) {
      const res = await call("/v1/items?date=2026-12-20", {
        headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
      });
      assert.equal(res.status, 200);
    }
    const blocked = await call("/v1/items?date=2026-12-20", {
      headers: { Authorization: `Bearer ${TOKEN_A_PLAIN}` },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "rate_limited");
    assert.ok(Number(blocked.headers.get("Retry-After")) >= 1);
  });

  it("manages PAT lifecycle: creates once with hash only, lists metadata without hash, and revokes with ownership check", async () => {
    const stored: Array<PersonalAccessTokenMetadata & { user_id: string; token_hash: string }> = [];
    const patStore: PatManagementStore = {
      async listTokens(userId) {
        return stored
          .filter((r) => r.user_id === userId)
          .map(({ user_id: _u, token_hash: _h, ...meta }) => meta);
      },
      async countActiveTokens(userId) {
        return stored.filter((r) => r.user_id === userId && !r.revoked_at).length;
      },
      async insertToken(input) {
        const rec = {
          id: ITEM_A9,
          user_id: input.userId,
          name: input.name,
          token_prefix: input.tokenPrefix,
          token_hash: input.tokenHash,
          scope: input.scope,
          created_at: "2026-12-20T10:00:00.000Z",
          expires_at: input.expiresAt,
          last_used_at: null,
          revoked_at: null,
        };
        stored.push(rec);
        const { user_id: _u, token_hash: _h, ...meta } = rec;
        return meta;
      },
      async revokeToken(userId, tokenId, revokedAt) {
        const found = stored.find((r) => r.user_id === userId && r.id === tokenId && !r.revoked_at);
        if (!found) return false;
        found.revoked_at = revokedAt;
        return true;
      },
    };

    const created = await handlePatManagementAction(
      USER_A,
      { action: "pat_create", name: "Muse Morning Digest", expires_in_days: 90 },
      patStore,
      new Date("2026-12-20T10:00:00.000Z"),
    );
    assert.ok(created);
    assert.equal(created.status, 201);
    const plaintext = String(created.body.token);
    assert.ok(plaintext.startsWith(PAT_TOKEN_PREFIX));
    assert.equal(stored.length, 1);
    assert.equal(stored[0]!.token_hash, await sha256Hex(plaintext));
    assert.notEqual(stored[0]!.token_hash, plaintext);

    // List returns metadata only — never token_hash or plaintext
    const listed = await handlePatManagementAction(USER_A, { action: "pat_list" }, patStore);
    assert.ok(listed);
    assert.equal(listed.status, 200);
    const listArr = listed.body.tokens as Record<string, unknown>[];
    assert.equal(listArr.length, 1);
    assert.equal(listArr[0]!.token_hash, undefined);
    assert.equal(listArr[0]!.token, undefined);
    assert.equal(listArr[0]!.token_prefix, plaintext.slice(0, 14));

    // User B cannot revoke User A's token
    const crossRevoke = await handlePatManagementAction(
      USER_B,
      { action: "pat_revoke", token_id: ITEM_A9 },
      patStore,
    );
    assert.ok(crossRevoke);
    assert.equal(crossRevoke.status, 404);
    assert.equal(stored[0]!.revoked_at, null);

    // User A can revoke their own token
    const ownRevoke = await handlePatManagementAction(
      USER_A,
      { action: "pat_revoke", token_id: ITEM_A9 },
      patStore,
    );
    assert.ok(ownRevoke);
    assert.equal(ownRevoke.status, 200);
    assert.ok(stored[0]!.revoked_at);
  });

  it("wires config.toml, deploy workflow, and RLS/revoke migration properly", () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const config = readFileSync(path.join(root, "supabase/config.toml"), "utf8");
    const workflow = readFileSync(
      path.join(root, ".github/workflows/deploy-supabase-functions.yml"),
      "utf8",
    );
    const migration = readFileSync(
      path.join(root, "supabase/migrations/20261220160000_personal_access_tokens.sql"),
      "utf8",
    );

    assert.match(config, /\[functions\.items-read-api\]\s*\nverify_jwt = false/);
    assert.match(
      workflow,
      /supabase functions deploy items-read-api [^\n]*--no-verify-jwt/,
    );
    assert.match(migration, /enable row level security/i);
    assert.match(migration, /revoke all on table public\.personal_access_tokens from anon, authenticated/i);
    assert.match(migration, /scope = 'read:items'/);
  });
});
