import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildScanNoteFields,
  imageOcrItemUpdate,
  pendingImageItemMetadata,
  readLeadingPageDate,
  scanNoteTitleAndDate,
} from "../../../supabase/functions/_shared/scan-note.ts";
import { parseInboundText } from "../../../shared/ingest/supabaseIngestRows.js";
import { CONTEXT_PARSED_AT_KEY } from "../../../shared/ingest/parseIncomingMessage.js";
import { resolveItemNotifyAt } from "../../../supabase/functions/_shared/whatsapp-reminders.ts";
import { SYNTHETIC_SCAN_PAGE } from "./fixtures/scan-page-synthetic.ts";

const NOW = new Date("2026-11-30T10:00:00+02:00");

describe("scan note title + page date", () => {
  it("skips the leading date line and stray separators in the title", () => {
    const { title, pageDate } = scanNoteTitleAndDate(SYNTHETIC_SCAN_PAGE, { now: NOW });
    assert.equal(title, "רשימת בדיקה לפרויקט הדוגמה");
    assert.deepEqual(pageDate, { iso: "2020-11-30", raw: "30/11/20" });
    assert.doesNotMatch(title, /^[\s/.\-]/);
    assert.doesNotMatch(title, /\/\s*\/|[/.\-]$/);
  });

  it("handles a date glued to text, 4-digit years and dotted dates", () => {
    assert.deepEqual(scanNoteTitleAndDate("30.11.2026 פגישה עם ספק\nשורה", { now: NOW }), {
      title: "פגישה עם ספק",
      pageDate: { iso: "2026-11-30", raw: "30.11.2026" },
    });
    assert.equal(scanNoteTitleAndDate("30/11\nסיכום שבועי", { now: NOW }).pageDate?.iso, "2026-11-30");
  });

  it("does not treat list numbers, fractions, percents or impossible dates as a page date", () => {
    for (const first of ["10-12 אנשים הגיעו", "3/4 כוס סוכר", "1/3% בלבד", "3-5% מהסכום", "31/02/26 משהו", "99/99/99"]) {
      assert.equal(readLeadingPageDate(first, NOW)?.date ?? null, null, first);
      const { title, pageDate } = scanNoteTitleAndDate(`${first}\nהמשך`, { now: NOW });
      assert.equal(pageDate, null, first);
      assert.ok(title.length > 0);
    }
    assert.equal(scanNoteTitleAndDate("10-12 אנשים הגיעו", { now: NOW }).title, "10-12 אנשים הגיעו");
  });

  it("falls back to the given title, then to a constant, never an empty title", () => {
    assert.equal(scanNoteTitleAndDate("30/11/20\n///\n..", { fallbackTitle: "כותרת OCR", now: NOW }).title, "כותרת OCR");
    assert.equal(scanNoteTitleAndDate("30/11/20", { now: NOW }).title, "סריקה");
    assert.equal(scanNoteTitleAndDate("", { now: NOW }).title, "סריקה");
  });
});

describe("buildScanNoteFields (whole page stays one note)", () => {
  const parsed = parseInboundText(SYNTHETIC_SCAN_PAGE, {
    sourceType: "notebook_ocr",
    referenceDate: NOW,
  })[0];

  it("keeps the full corrected text, no due date, not actionable, marked as parsed", () => {
    const scan = buildScanNoteFields({ correctedText: SYNTHETIC_SCAN_PAGE, parsed, now: NOW });
    assert.equal(scan.content, SYNTHETIC_SCAN_PAGE.trim());
    assert.ok(scan.content.split("\n").length >= 25);
    assert.equal(scan.due_date, null);
    assert.equal(scan.is_actionable, false);
    assert.equal(scan.title, "רשימת בדיקה לפרויקט הדוגמה");
    assert.equal(scan.metadata[CONTEXT_PARSED_AT_KEY], NOW.toISOString());
    assert.equal(scan.metadata.page_date, "2020-11-30");
    assert.equal(scan.metadata.page_date_raw, "30/11/20");
  });

  it("removes every reminder time from the stored analysis", () => {
    const scan = buildScanNoteFields({ correctedText: SYNTHETIC_SCAN_PAGE, parsed, now: NOW });
    const analysis = scan.metadata.analysis as Record<string, unknown>;
    assert.ok(analysis);
    assert.equal(analysis.target_at, null);
    assert.equal(analysis.notify_at, null);
    assert.match(String(analysis.formatted), /מועד_יעד: חסר/);
    assert.match(String(analysis.formatted), /מועד_התראה: חסר/);
    assert.equal(scan.metadata.reminder_recurrence, undefined);
    assert.equal(scan.metadata.reminder_manual, undefined);
    assert.equal(scan.metadata.checklist, undefined);
    assert.equal(
      resolveItemNotifyAt({
        is_actionable: scan.is_actionable,
        due_date: scan.due_date,
        metadata: scan.metadata,
      }),
      null,
    );
  });

  it("works without any parse result", () => {
    const scan = buildScanNoteFields({ correctedText: "  שורה אחת  ", now: NOW });
    assert.equal(scan.title, "שורה אחת");
    assert.equal(scan.content, "שורה אחת");
    assert.deepEqual(scan.tags, []);
    assert.equal(scan.metadata.analysis, undefined);
  });

  it("carries the marker both web and mobile hooks use to skip re-parsing", () => {
    // web/src/lib/parse-incoming-message.ts itemNeedsContextParse() and
    // mobile useIncomingContextParse both return early on this metadata key.
    const scan = buildScanNoteFields({ correctedText: SYNTHETIC_SCAN_PAGE, parsed, now: NOW });
    assert.ok(CONTEXT_PARSED_AT_KEY in scan.metadata);
    assert.ok(!Number.isNaN(Date.parse(String(scan.metadata[CONTEXT_PARSED_AT_KEY]))));
  });
});

describe("OCR write paths mark items as parsed and keep the page", () => {
  it("imageOcrItemUpdate (WhatsApp image) writes the full page as one note", () => {
    const parsed = parseInboundText(SYNTHETIC_SCAN_PAGE, { sourceType: "notebook_ocr", referenceDate: NOW })[0];
    const update = imageOcrItemUpdate({
      existingMetadata: { source: "image", whatsapp_message_id: "m1", chat_id: "c1" },
      correctedText: SYNTHETIC_SCAN_PAGE,
      rawText: SYNTHETIC_SCAN_PAGE,
      engine: "test",
      parsed,
      now: NOW,
    });
    const metadata = update.metadata;
    assert.equal(update.title, "רשימת בדיקה לפרויקט הדוגמה");
    assert.equal(update.content, SYNTHETIC_SCAN_PAGE.trim());
    assert.equal(update.due_date, null);
    assert.equal(update.is_actionable, false);
    assert.ok(CONTEXT_PARSED_AT_KEY in metadata);
    assert.equal(metadata.page_date, "2020-11-30");
    assert.equal(metadata.whatsapp_message_id, "m1");
    assert.equal(metadata.vision_engine, "test");
    assert.equal(metadata.corrected_transcription, SYNTHETIC_SCAN_PAGE.trim());
    assert.equal((metadata.analysis as Record<string, unknown>).notify_at, null);
  });

  it("the pending placeholder is created already marked as parsed", () => {
    const metadata = pendingImageItemMetadata({ messageId: "m2", chatId: "c1" }, NOW);
    assert.equal(metadata[CONTEXT_PARSED_AT_KEY], NOW.toISOString());
    assert.equal(metadata.whatsapp_message_id, "m2");
    assert.equal(metadata.source, "image");
  });
});

describe("shared parser is unchanged for non-OCR sources", () => {
  const opts = { timezone: "Asia/Jerusalem", referenceDate: new Date("2025-06-18T12:00:00+03:00") };

  it("typed text and WhatsApp text still get due date, notify_at and actionable", () => {
    for (const sourceType of ["typed_text", "whatsapp_text"] as const) {
      const [item] = parseInboundText("מחר ב-10 להתקשר למוסך", { sourceType, ...opts });
      assert.equal(item?.is_actionable, true);
      assert.match(item?.due_date ?? "", /2025-06-19T10:00:00/);
      const analysis = item?.analysis as { notify_at?: string | null };
      assert.ok(analysis?.notify_at);
    }
  });

  it("voice text keeps its schedule", () => {
    const [item] = parseInboundText("תזכיר לי מחר ב-9 לשלם חשבון", { sourceType: "whatsapp_voice", ...opts });
    assert.ok(item?.due_date);
  });
});

describe("OCR unsure markers in titles", () => {
  it("drops [?] and keeps the first reading of [a|b] in the title only", () => {
    assert.equal(scanNoteTitleAndDate("30/11/26\nפגישה עם [?] מחר", { now: NOW }).title, "פגישה עם מחר");
    assert.equal(scanNoteTitleAndDate("[הרופא|הלקוח] אישר נוסח", { now: NOW }).title, "הרופא אישר נוסח");
    assert.equal(scanNoteTitleAndDate("[?]\nשורה שנייה", { now: NOW }).title, "שורה שנייה");
  });

  it("never edits the body: markers stay in content", () => {
    const text = "30/11/26\nכותרת\nעלות 3-[?]% ו-[הרופא|הלקוח]";
    assert.equal(buildScanNoteFields({ correctedText: text, now: NOW }).content, text);
  });
});
