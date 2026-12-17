import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { GreenApiJournalText } from "../../../supabase/functions/_shared/green-api-chats.ts";
import { runWhatsAppGroupInboxCatchup } from "../../../supabase/functions/_shared/whatsapp-group-inbox-catchup.ts";
import type { CatchupFetchers } from "../../../supabase/functions/_shared/whatsapp-group-catchup-cron.ts";

type Row = Record<string, unknown>;

function getPath(row: Row, col: string): unknown {
  if (col.includes("->>")) {
    const [base = "", key = ""] = col.split("->>");
    const obj = row[base] as Row | undefined;
    return obj ? obj[key] : undefined;
  }
  return row[col];
}

function fakeDb(tables: Record<string, Row[]>) {
  const pk: Record<string, string[]> = { whatsapp_inbound_seen: ["user_id", "message_id"] };
  function builder(table: string) {
    const rows = (tables[table] ??= []);
    const preds: Array<(row: Row) => boolean> = [];
    let op: "select" | "update" | "insert" | "upsert" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    let ignoreDup = false;
    let single = false;
    let limitN = Infinity;
    const api: Record<string, unknown> = {
      select() { return api; },
      eq(col: string, v: unknown) { preds.push((r) => getPath(r, col) === v); return api; },
      is(col: string, v: unknown) { preds.push((r) => (getPath(r, col) ?? null) === v); return api; },
      not(col: string, _op: string, _v: unknown) { preds.push((r) => getPath(r, col) != null); return api; },
      in(col: string, vs: unknown[]) { preds.push((r) => vs.includes(getPath(r, col))); return api; },
      filter(col: string, _op: string, v: unknown) { preds.push((r) => getPath(r, col) === v); return api; },
      order() { return api; },
      limit(n: number) { limitN = n; return api; },
      maybeSingle() { single = true; return api; },
      update(p: Row) { op = "update"; payload = p; return api; },
      insert(p: Row | Row[]) { op = "insert"; payload = p; return api; },
      upsert(p: Row, o: { ignoreDuplicates?: boolean }) { op = "upsert"; payload = p; ignoreDup = !!o?.ignoreDuplicates; return api; },
      delete() { op = "delete"; return api; },
      then(resolve: (v: { data: unknown; error: null }) => void) {
        const match = rows.filter((r) => preds.every((p) => p(r)));
        let data: unknown = null;
        if (op === "select") data = single ? match[0] ?? null : match.slice(0, limitN);
        if (op === "update") { for (const r of match) Object.assign(r, payload); data = match; }
        if (op === "insert") {
          const list = Array.isArray(payload) ? payload : [payload!];
          rows.push(...list.map((r) => ({ ...r })));
          data = list;
        }
        if (op === "upsert") {
          const row = payload as Row;
          const keys = pk[table] ?? ["id"];
          const exists = rows.some((r) => keys.every((k) => r[k] === row[k]));
          if (exists && ignoreDup) data = [];
          else { rows.push({ ...row }); data = [row]; }
        }
        if (op === "delete") { for (const r of match) rows.splice(rows.indexOf(r), 1); data = match; }
        resolve({ data, error: null });
      },
    };
    return api;
  }
  return { from: (t: string) => builder(t), tables };
}

const GROUP = "120363000000000001@g.us";
const USER = "u1";
const NOW = Date.parse("2026-10-23T15:00:00Z");
const WATERMARK = "2026-10-23T14:25:38Z";
const CONNECTED_BEFORE = "2026-10-23T14:00:00Z";
const wmSec = Math.floor(Date.parse(WATERMARK) / 1000);

function msg(id: string, ts: number, text = "לקנות חלב מהמכולת", chatId = GROUP): GreenApiJournalText {
  return { messageId: id, chatId, text, timestamp: ts, chatName: "קליטה", outgoing: true };
}

function tablesFor(since: string | null) {
  return {
    users: [{
      id: USER,
      phone_verified: true,
      whatsapp_capture_group_chat_id: GROUP,
      whatsapp_capture_group_name: "משימות ארז",
      whatsapp_group_catchup_since: since,
    }],
    mindtasker_items: [] as Row[],
    source_materials: [] as Row[],
    whatsapp_inbound_seen: [] as Row[],
  } as Record<string, Row[]>;
}

function gateway(connectedAt: string | null) {
  return {
    instance_id: "1101",
    api_token: "tok-tok-tok-tok",
    api_url: "https://api.green-api.com",
    connected_at: connectedAt,
  };
}

function fetchers(rows: GreenApiJournalText[], seen: { minutes: number }) : CatchupFetchers {
  return {
    journal: async (_creds, minutes) => {
      seen.minutes = minutes;
      return rows;
    },
    history: async () => [],
  };
}

const freshTs = wmSec + 400;

describe("catchupInbox", () => {
  it("skips messages older than whatsapp_group_catchup_since and imports a newer user message", async () => {
    const db = fakeDb(tablesFor(WATERMARK));
    const seen = { minutes: 0 };
    const res = await runWhatsAppGroupInboxCatchup(
      db as never,
      USER,
      gateway(CONNECTED_BEFORE),
      {
        nowMs: NOW,
        fetchers: fetchers([
          msg("old", wmSec - 3600, "משימה ישנה"),
          msg("at", wmSec, "בדיוק על הסימן"),
          msg("zero", 0, "בלי זמן"),
          msg("fresh", freshTs, "לקנות חלב מהמכולת"),
        ], seen),
      },
    );
    assert.equal(res.inserted, 1);
    assert.ok(seen.minutes > 0 && seen.minutes < 7 * 24 * 60);
    const ids = db.tables.mindtasker_items!.map((row) => (row.metadata as Row).whatsapp_message_id);
    assert.deepEqual(ids, ["fresh"]);
    assert.equal((db.tables.mindtasker_items![0]!.metadata as Row).catchup_via, "connect");
    assert.deepEqual(
      db.tables.whatsapp_inbound_seen!.map((row) => row.message_id),
      ["fresh"],
    );
    assert.equal(db.tables.whatsapp_inbound_seen![0]!.via, "connect");
    const advanced = Date.parse(String(db.tables.users![0]!.whatsapp_group_catchup_since));
    assert.ok(advanced > Date.parse(WATERMARK));
  });

  it("skips ids already in whatsapp_inbound_seen even when the notebook item is gone", async () => {
    const tables = tablesFor(WATERMARK);
    tables.whatsapp_inbound_seen!.push({ user_id: USER, message_id: "deleted", via: "webhook" });
    const db = fakeDb(tables);
    const res = await runWhatsAppGroupInboxCatchup(
      db as never,
      USER,
      gateway(CONNECTED_BEFORE),
      {
        nowMs: NOW,
        fetchers: fetchers([
          msg("deleted", freshTs, "נמחק מהמחברת"),
          msg("fresh", freshTs + 10, "משימה חדשה"),
        ], { minutes: 0 }),
      },
    );
    assert.equal(res.inserted, 1);
    const ids = db.tables.mindtasker_items!.map((row) => (row.metadata as Row).whatsapp_message_id);
    assert.deepEqual(ids, ["fresh"]);
    const seenIds = db.tables.whatsapp_inbound_seen!.map((row) => row.message_id).sort();
    assert.deepEqual(seenIds, ["deleted", "fresh"]);
  });

  it("skips bot reminders, notebook notices, and sendByApi messages", async () => {
    const db = fakeDb(tablesFor(WATERMARK));
    const res = await runWhatsAppGroupInboxCatchup(
      db as never,
      USER,
      gateway(CONNECTED_BEFORE),
      {
        nowMs: NOW,
        fetchers: fetchers([
          msg("rem", freshTs, "⏰ תזכורת משימה מ-BabiTk\n\nלקנות חלב"),
          msg("note", freshTs + 5, "📒 יש לך פריט אחד במחברת שמחכה לטיפול"),
          msg("many", freshTs + 6, "📒 יש לך 4 פריטים במחברת שמחכים לטיפול"),
          { ...msg("api", freshTs + 7, "לקנות חלב מהמכולת"), sendByApi: true },
          msg("digest", freshTs + 8, "ריכוז תזכורות (23/10/2026) מ-BabiTk"),
          msg("user", freshTs + 9, "לקנות חלב מהמכולת"),
        ], { minutes: 0 }),
      },
    );
    assert.equal(res.inserted, 1);
    const ids = db.tables.mindtasker_items!.map((row) => (row.metadata as Row).whatsapp_message_id);
    assert.deepEqual(ids, ["user"]);
    assert.deepEqual(
      db.tables.whatsapp_inbound_seen!.map((row) => row.message_id),
      ["user"],
    );
  });

  it("imports nothing and sets the watermark when it is missing", async () => {
    const db = fakeDb(tablesFor(null));
    const seen = { minutes: 0 };
    const res = await runWhatsAppGroupInboxCatchup(
      db as never,
      USER,
      gateway(CONNECTED_BEFORE),
      {
        nowMs: NOW,
        fetchers: fetchers([msg("ancient", freshTs, "היסטוריה ישנה")], seen),
      },
    );
    assert.equal(res.inserted, 0);
    assert.equal(seen.minutes, 15);
    assert.equal(db.tables.mindtasker_items!.length, 0);
    assert.equal(db.tables.users![0]!.whatsapp_group_catchup_since, new Date(NOW).toISOString());
  });

  it("does not import while the gateway has no connected_at", async () => {
    const db = fakeDb(tablesFor(WATERMARK));
    const res = await runWhatsAppGroupInboxCatchup(
      db as never,
      USER,
      gateway(null),
      {
        nowMs: NOW,
        fetchers: fetchers([msg("fresh", freshTs)], { minutes: 0 }),
      },
    );
    assert.equal(res.inserted, 0);
    assert.equal(db.tables.mindtasker_items!.length, 0);
  });

  it("raises a stale watermark to a newer reconnect and does not backfill old history", async () => {
    const db = fakeDb(tablesFor(WATERMARK));
    const connectedAt = new Date(NOW).toISOString();
    const res = await runWhatsAppGroupInboxCatchup(
      db as never,
      USER,
      gateway(connectedAt),
      {
        nowMs: NOW,
        fetchers: fetchers([
          msg("week-old", wmSec + 60, "משימה מלפני החיבור"),
          msg("bot", wmSec + 80, "⏰ תזכורת משימה מ-BabiTk\n\nתזכורת ישנה"),
          msg("just-now", Math.floor(NOW / 1000) - 20, "נשלח תוך כדי חיבור"),
        ], { minutes: 0 }),
      },
    );
    assert.equal(res.inserted, 0);
    assert.equal(db.tables.mindtasker_items!.length, 0);
    assert.equal(db.tables.users![0]!.whatsapp_group_catchup_since, connectedAt);
  });
});
