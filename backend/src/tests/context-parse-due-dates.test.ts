import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
  withContextParsedAt,
  CONTEXT_PARSED_AT_KEY,
  hasContextParsedAt,
} from "../../../shared/ingest/contextParsedAt.js";
import {
  contextParsePatch,
  isAlreadyContextParsed,
  itemNeedsContextParse,
  preserveExistingDueDate,
  sourceTextForContextParse,
} from "../../../shared/ingest/contextParse.js";
import { parseIncomingMessage } from "../../../shared/ingest/parseIncomingMessage.js";

const TZ = "Asia/Jerusalem";
const NOW = new Date("2026-11-30T12:00:00+02:00");
const RECORDING_NOW = new Date("2026-11-30T13:20:46+02:00");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function dueIl(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString("sv-SE", { timeZone: TZ });
}

function parseDue(text: string, now = NOW): string | null {
  return parseIncomingMessage(text, { timezone: TZ, now })[0]?.due_date ?? null;
}

describe("table: spoken Hebrew time phrases", () => {
  const cases: Array<{ text: string; expectedIl: string }> = [
    { text: "בשמונה בערב", expectedIl: "2026-11-30 20:00:00" },
    { text: "לצאת לריצה בשמונה בערב", expectedIl: "2026-11-30 20:00:00" },
    { text: "מחר ב9", expectedIl: "2026-12-01 09:00:00" },
    { text: "מחר בבוקר", expectedIl: "2026-12-01 09:00:00" },
    { text: "בעוד שעתיים", expectedIl: "2026-11-30 14:00:00" },
    { text: "ביום רביעי בשלוש", expectedIl: "2026-12-02 03:00:00" },
    { text: "ביום רביעי בשלוש בערב", expectedIl: "2026-12-02 15:00:00" },
  ];

  for (const { text, expectedIl } of cases) {
    it(`parses «${text}» as ${expectedIl} Asia/Jerusalem`, () => {
      assert.equal(dueIl(parseDue(text)), expectedIl, text);
    });
  }
});

describe("today's in-app recording transcript", () => {
  const transcript = "נצאת תהם לריצה בשמונה בערב.";

  it("shared parser sets 30.11.2026 20:00 and strips the clock from the title", () => {
    const item = parseIncomingMessage(transcript, {
      timezone: TZ,
      now: RECORDING_NOW,
    })[0];
    assert.ok(item);
    assert.equal(dueIl(item.due_date), "2026-11-30 20:00:00");
    assert.equal(item.title.includes("בשמונה"), false);
    assert.equal(item.content.includes("בשמונה"), false);
  });

  it("re-parsing the cleaned title alone would drop the due date (the old hook bug)", () => {
    const item = parseIncomingMessage(transcript, {
      timezone: TZ,
      now: RECORDING_NOW,
    })[0]!;
    const wiped = parseIncomingMessage(`${item.title}\n${item.content}`, {
      timezone: TZ,
      now: RECORDING_NOW,
    })[0];
    assert.equal(wiped?.due_date ?? null, null);
  });

  it("contextParsePatch reads corrected_transcription and keeps 20:00", () => {
    const parsed = parseIncomingMessage(transcript, {
      timezone: TZ,
      now: RECORDING_NOW,
    })[0]!;
    const patch = contextParsePatch(
      {
        title: parsed.title,
        content: parsed.content,
        due_date: parsed.due_date,
        metadata: {
          source: "app_voice",
          corrected_transcription: transcript,
          whisper_transcription: transcript,
        },
      },
      { timezone: TZ, now: RECORDING_NOW },
    );
    assert.ok(patch);
    assert.equal(dueIl(patch.due_date), "2026-11-30 20:00:00");
    assert.ok(hasContextParsedAt(patch.metadata));
  });
});

describe("contextParsePatch never overwrites an existing due_date with null", () => {
  it("keeps the server due date when only the cleaned title is available", () => {
    const existing = "2026-11-30T20:00:00+02:00";
    const patch = contextParsePatch(
      {
        title: "נצאת תהם לריצה .",
        content: "נצאת תהם לריצה .",
        due_date: existing,
        metadata: { source: "app_voice" },
      },
      { timezone: TZ, now: RECORDING_NOW },
    );
    assert.ok(patch);
    assert.equal(patch.due_date, existing);
  });

  it("preserveExistingDueDate prefers a newly parsed due, else keeps the existing one", () => {
    assert.equal(
      preserveExistingDueDate("2026-11-30T20:00:00+02:00", null),
      "2026-11-30T20:00:00+02:00",
    );
    assert.equal(
      preserveExistingDueDate("2026-11-30T20:00:00+02:00", "2026-12-01T09:00:00+02:00"),
      "2026-12-01T09:00:00+02:00",
    );
    assert.equal(preserveExistingDueDate(null, null), null);
  });
});

describe("itemNeedsContextParse skips items that are already parsed", () => {
  const recent = {
    title: "לצאת לריצה",
    content: "",
    created_at: NOW.toISOString(),
  };

  it("skips when context_parsed_at is set", () => {
    assert.equal(
      itemNeedsContextParse({
        ...recent,
        metadata: { [CONTEXT_PARSED_AT_KEY]: NOW.toISOString() },
      }),
      false,
    );
  });

  it("skips explicit BabiSnap voice items", () => {
    assert.equal(
      itemNeedsContextParse({
        ...recent,
        metadata: { source: "voice", voice_explicit: true },
      }),
      false,
    );
    assert.equal(isAlreadyContextParsed({ source: "voice", voice_explicit: true }), true);
  });

  it("parses a recent unstamped item, using the transcript when the title is cleaned", () => {
    assert.equal(
      itemNeedsContextParse({
        title: "נצאת תהם לריצה .",
        content: "",
        created_at: NOW.toISOString(),
        metadata: {
          source: "app_voice",
          corrected_transcription: "נצאת תהם לריצה בשמונה בערב.",
        },
      }, { now: NOW }),
      true,
    );
    assert.equal(
      sourceTextForContextParse({
        title: "נצאת תהם לריצה .",
        content: "",
        metadata: { corrected_transcription: "נצאת תהם לריצה בשמונה בערב." },
      }),
      "נצאת תהם לריצה בשמונה בערב.",
    );
  });
});

describe("withContextParsedAt", () => {
  it("stamps context_parsed_at without dropping existing metadata", () => {
    const stamped = withContextParsedAt({ source: "app_voice", asr_engine: "groq" }, NOW);
    assert.equal(stamped.source, "app_voice");
    assert.equal(stamped.asr_engine, "groq");
    assert.equal(stamped[CONTEXT_PARSED_AT_KEY], NOW.toISOString());
  });
});

describe("ingest sites stamp context_parsed_at after the shared parser", () => {
  const voiceIngest = readFileSync(
    join(ROOT, "supabase/functions/_shared/voice-ingest.ts"),
    "utf8",
  );
  const webhook = readFileSync(
    join(ROOT, "supabase/functions/whatsapp-green-webhook/index.ts"),
    "utf8",
  );

  it("ingestRecordedAudio and applyVoiceTranscription stamp after parseInboundText", () => {
    assert.equal(voiceIngest.includes("usedSharedParser ? withContextParsedAt({})"), true);
    assert.match(voiceIngest, /ingestRecordedAudio[\s\S]*usedSharedParser \? withContextParsedAt/);
    assert.match(voiceIngest, /export async function applyVoiceTranscription[\s\S]*usedSharedParser \? withContextParsedAt/);
  });

  it("WhatsApp text and voice ingest stamps after parseInboundText", () => {
    assert.equal(webhook.includes("usedSharedParser ? withContextParsedAt({})"), true);
    assert.match(webhook, /whisper_transcription[\s\S]*usedSharedParser \? withContextParsedAt/);
  });
});
