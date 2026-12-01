import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  clampSummarizedTitle,
  cutAtWordBoundary,
  deterministicItemTitle,
  normalizeItemPresentation,
  normalizeItemPresentationAsync,
  presentInboundRows,
  shouldKeepClientTitle,
} from "../../../shared/ingest/normalizeItemPresentation.ts";
import { parseInboundText } from "../../../shared/ingest/supabaseIngestRows.ts";
import { parseIncomingMessage } from "../../../shared/ingest/parseIncomingMessage.ts";
import {
  handleVoiceIngest,
  hashDeviceToken,
  type DeviceTokenRecord,
  type StoredVoiceTask,
  type VoiceIngestStore,
} from "../../../supabase/functions/_shared/device-voice-ingest.ts";
import {
  ingestTitleGeminiEnabled,
  summarizeItemTitleWithGemini,
} from "../../../supabase/functions/_shared/item-title-gemini.ts";

const TZ = "Asia/Jerusalem";
const NOW = new Date("2026-12-01T09:48:00+02:00");

const REAL_TITLE =
  "תת השבוע התייחסות למיכאל מהנדס תאגיד יובלים בשומרון לגבי הנקודות שהוא העלה נתי צריך להוציא את זה ביום חמישי";
const REAL_TRANSCRIPT =
  "משימות לתת השבוע התייחסות למיכאל מהנדס תאגיד יובלים בשומרון לגבי הנקודות שהוא העלה נתי צריך להוציא את זה ביום חמישי";
const REAL_TOPIC_TITLE = "הנקודות שהוא העלה נתי";
const GEMINI_TITLE = "נתי צריך להוציא את זה";

const PARSE_OPTS = { timezone: TZ, referenceDate: NOW } as const;

function viaBabiTk(text: string) {
  return parseInboundText(text, { sourceType: "typed_text", ...PARSE_OPTS })[0];
}

function viaWhatsApp(text: string) {
  return parseInboundText(text, { sourceType: "whatsapp_text", ...PARSE_OPTS })[0];
}

function viaAppVoice(text: string) {
  return parseInboundText(text, { sourceType: "whatsapp_voice", ...PARSE_OPTS })[0];
}

function viaBabiSnap(text: string, title = text) {
  return normalizeItemPresentation({ sourceText: text, title, content: "" });
}

const PRESENTATION_CASES: Array<{
  name: string;
  text: string;
  incomingTitle?: string;
  expectTitle: string;
  expectContent: string;
  keepClient?: boolean;
}> = [
  {
    name: "real BabiSnap item (title as stored, without משימות ל)",
    text: REAL_TITLE,
    incomingTitle: REAL_TITLE,
    expectTitle: REAL_TOPIC_TITLE,
    expectContent: REAL_TITLE,
  },
  {
    name: "real transcript including משימות ל",
    text: REAL_TRANSCRIPT,
    incomingTitle: REAL_TRANSCRIPT,
    expectTitle: REAL_TOPIC_TITLE,
    expectContent: REAL_TRANSCRIPT,
  },
  {
    name: "short client title is kept",
    text: "ללכת לקניות",
    incomingTitle: "ללכת לקניות",
    expectTitle: "ללכת לקניות",
    expectContent: "",
    keepClient: true,
  },
  {
    name: "title+schedule capture keeps the time out of the title and out of content",
    text: "לקנות חלב מחר",
    incomingTitle: "לקנות חלב מחר",
    expectTitle: "לקנות חלב",
    expectContent: "",
  },
  {
    name: "clock phrase is stripped from the title only",
    text: "מחר ב-10 להתקשר למוסך",
    incomingTitle: "מחר ב-10 להתקשר למוסך",
    expectTitle: "להתקשר למוסך",
    expectContent: "",
  },
  {
    name: "empty title uses the source text",
    text: "לקנות חלב מחר",
    incomingTitle: "",
    expectTitle: "לקנות חלב",
    expectContent: "",
  },
];

describe("normalizeItemPresentation — defined BabiTk rule", () => {
  for (const row of PRESENTATION_CASES) {
    it(row.name, () => {
      const presented = normalizeItemPresentation({
        sourceText: row.text,
        title: row.incomingTitle,
        content: "",
      });
      assert.equal(presented.title, row.expectTitle);
      assert.equal(presented.content, row.expectContent);
      if (row.keepClient) assert.equal(presented.titleSource, "client");
    });
  }

  it("keeps a short typed title even when the source text is longer", () => {
    const presented = normalizeItemPresentation({
      sourceText: "לקנות חלב מחר בסופר",
      title: "לקנות חלב",
      content: "לקנות חלב מחר בסופר",
    });
    assert.equal(presented.title, "לקנות חלב");
    assert.equal(presented.titleSource, "client");
    assert.equal(presented.content, "לקנות חלב מחר בסופר");
  });

  it("does not keep a short title that still contains a time phrase", () => {
    assert.equal(shouldKeepClientTitle("לקנות חלב מחר"), false);
    assert.equal(shouldKeepClientTitle("ללכת לקניות"), true);
    assert.equal(shouldKeepClientTitle(""), false);
    assert.equal(shouldKeepClientTitle(REAL_TITLE), false);
  });

  it("clamps a Gemini line to 8 words and strips quotes", () => {
    assert.equal(clampSummarizedTitle('  «נתי צריך להוציא את זה»  '), GEMINI_TITLE);
    assert.equal(
      wordCutCheck(),
      "אחת שתיים שלוש ארבע חמש שש שבע שמונה",
    );
  });
});

function wordCutCheck(): string {
  return cutAtWordBoundary("אחת שתיים שלוש ארבע חמש שש שבע שמונה תשע עשר");
}

describe("normalizeItemPresentation — channel parity", () => {
  const texts = [
    REAL_TRANSCRIPT,
    REAL_TITLE,
    "ללכת לקניות",
    "לקנות חלב מחר",
    "מחר ב-10 להתקשר למוסך",
  ];

  for (const text of texts) {
    it(`same title and content for ${text.slice(0, 24)}… via BabiTk, WhatsApp and BabiSnap`, () => {
      const tk = viaBabiTk(text);
      const wa = viaWhatsApp(text);
      const voice = viaAppVoice(text);
      const snap = viaBabiSnap(text);
      assert.ok(tk && wa && voice);
      assert.equal(tk.title, wa.title);
      assert.equal(tk.content, wa.content);
      assert.equal(tk.title, voice.title);
      assert.equal(tk.content, voice.content);
      assert.equal(snap.title, tk.title);
      assert.equal(snap.content, tk.content);
      const typed = parseIncomingMessage(text, { timezone: TZ, now: NOW })[0];
      assert.ok(typed);
      assert.equal(typed.title, tk.title);
      assert.equal(typed.content, tk.content);
    });
  }

  it("does not change due_date when presenting parsed rows", async () => {
    const parsed = viaWhatsApp("מחר ב-10 להתקשר למוסך");
    assert.ok(parsed?.due_date);
    const [presented] = await presentInboundRows("מחר ב-10 להתקשר למוסך", [
      { title: parsed.title, content: parsed.content, due_date: parsed.due_date },
    ]);
    assert.equal(presented?.title, "להתקשר למוסך");
    assert.equal(presented?.due_date, parsed.due_date);
  });
});

describe("normalizeItemPresentation — Gemini summarizer", () => {
  it("uses a successful Gemini title and keeps the full original in content", async () => {
    const presented = await normalizeItemPresentationAsync({
      sourceText: REAL_TRANSCRIPT,
      title: REAL_TITLE,
      content: "",
      summarize: async () => GEMINI_TITLE,
    });
    assert.equal(presented.title, GEMINI_TITLE);
    assert.equal(presented.content, REAL_TRANSCRIPT);
    assert.equal(presented.titleSource, "gemini");
  });

  it("falls back to the topic title when Gemini returns null", async () => {
    const presented = await normalizeItemPresentationAsync({
      sourceText: REAL_TITLE,
      title: REAL_TITLE,
      content: "",
      summarize: async () => null,
    });
    assert.equal(presented.title, REAL_TOPIC_TITLE);
    assert.equal(presented.content, REAL_TITLE);
    assert.equal(presented.titleSource, "topic");
  });

  it("falls back to the topic title when Gemini times out or throws", async () => {
    const presented = await normalizeItemPresentationAsync({
      sourceText: REAL_TITLE,
      title: REAL_TITLE,
      content: "",
      summarize: async () => {
        throw new DOMException("The operation was aborted.", "TimeoutError");
      },
    });
    assert.equal(presented.title, REAL_TOPIC_TITLE);
    assert.equal(presented.content, REAL_TITLE);
    assert.equal(presented.titleSource, "topic");
  });

  it("parity: a mocked Gemini title is the same on all three server paths", async () => {
    const summarize = async () => GEMINI_TITLE;
    const snap = await normalizeItemPresentationAsync({
      sourceText: REAL_TRANSCRIPT,
      title: REAL_TRANSCRIPT,
      content: "",
      summarize,
    });
    const [wa] = await presentInboundRows(REAL_TRANSCRIPT, [
      { title: REAL_TRANSCRIPT, content: "" },
    ], summarize);
    const [tk] = await presentInboundRows(REAL_TRANSCRIPT, [
      { title: REAL_TRANSCRIPT, content: "" },
    ], summarize);
    assert.equal(snap.title, GEMINI_TITLE);
    assert.equal(wa?.title, GEMINI_TITLE);
    assert.equal(tk?.title, GEMINI_TITLE);
    assert.equal(snap.content, REAL_TRANSCRIPT);
    assert.equal(wa?.content, REAL_TRANSCRIPT);
    assert.equal(tk?.content, REAL_TRANSCRIPT);
  });
});

describe("summarizeItemTitleWithGemini — fail soft", () => {
  it("is on by default and off when the env switch is false/off", () => {
    assert.equal(ingestTitleGeminiEnabled(""), true);
    assert.equal(ingestTitleGeminiEnabled(undefined), true);
    assert.equal(ingestTitleGeminiEnabled("off"), false);
    assert.equal(ingestTitleGeminiEnabled("0"), false);
    assert.equal(ingestTitleGeminiEnabled("on"), true);
  });

  it("returns null on timeout, 429, and missing key, without throwing", async () => {
    assert.equal(await summarizeItemTitleWithGemini(REAL_TITLE), null);

    const timeoutFetch: typeof fetch = async () => {
      throw new DOMException("The operation was aborted.", "TimeoutError");
    };
    assert.equal(await summarizeItemTitleWithGemini(REAL_TITLE, { fetchImpl: timeoutFetch }), null);

    const previous = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "sk-test-not-a-real-key";
    try {
      const quotaFetch: typeof fetch = async () =>
        new Response(JSON.stringify({ error: { message: "RESOURCE_EXHAUSTED" } }), { status: 429 });
      assert.equal(await summarizeItemTitleWithGemini(REAL_TITLE, { fetchImpl: quotaFetch }), null);
    } finally {
      if (previous == null) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previous;
    }
  });

  it("reads the text from a successful generateContent body", async () => {
    const previous = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "sk-test-not-a-real-key";
    try {
      const okFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: GEMINI_TITLE }] } }] }),
          { status: 200 },
        );
      assert.equal(await summarizeItemTitleWithGemini(REAL_TITLE, { fetchImpl: okFetch }), GEMINI_TITLE);
    } finally {
      if (previous == null) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previous;
    }
  });
});

function memoryStore(): VoiceIngestStore & {
  inserted: Array<{
    title: string;
    content: string;
    dueAt: string | null;
    metadata: Record<string, unknown>;
  }>;
} {
  const device: DeviceTokenRecord = {
    id: "token-1",
    userId: "user-1",
    revokedAt: null,
    requestTimestamps: [],
  };
  const inserted: Array<{
    title: string;
    content: string;
    dueAt: string | null;
    metadata: Record<string, unknown>;
  }> = [];
  const tasks = new Map<string, StoredVoiceTask>();
  return {
    inserted,
    async findToken(hash) {
      const expected = await hashDeviceToken("babi_test_token_value_0123456789");
      return hash === expected ? { ...device, requestTimestamps: [...device.requestTimestamps] } : null;
    },
    async findByClientId(_userId, clientId) {
      return tasks.get(clientId) ?? null;
    },
    async saveRateLimit(_tokenId, timestamps) {
      device.requestTimestamps.splice(0, device.requestTimestamps.length, ...timestamps);
    },
    async touchToken() {},
    async loadAllowedTagNames() {
      return [];
    },
    async listTags() {
      return [];
    },
    async insertTask(input) {
      const clientId = input.metadata.voice_client_id;
      if (typeof clientId === "string" && tasks.has(clientId)) return { conflict: true };
      const task = { id: `task-${inserted.length + 1}`, dueAt: input.dueAt };
      inserted.push({
        title: input.title,
        content: input.content,
        dueAt: input.dueAt,
        metadata: input.metadata,
      });
      if (typeof clientId === "string") tasks.set(clientId, task);
      return task;
    },
  };
}

function ingestRequest(body: unknown): Request {
  return new Request("https://example.test/voice-ingest", {
    method: "POST",
    headers: {
      Authorization: "Bearer babi_test_token_value_0123456789",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("voice-ingest presentation (BabiSnap path)", () => {
  it("stores the full original wording in content and a short title, and keeps due_date", async () => {
    const store = memoryStore();
    const response = await handleVoiceIngest(
      ingestRequest({
        title: REAL_TITLE,
        type: "task",
        source: "voice",
        due_date: "2026-12-03",
        due_time: "10:00",
        client_id: "bsnap-real-1",
      }),
      store,
      NOW,
      { summarizeTitle: async () => null },
    );
    assert.equal(response.status, 201);
    assert.equal(store.inserted[0]?.title, REAL_TOPIC_TITLE);
    assert.equal(store.inserted[0]?.content, REAL_TITLE);
    assert.match(store.inserted[0]?.dueAt ?? "", /2026-12-03T10:00:00\+02:00/);
    assert.equal(store.inserted[0]?.metadata.voice_explicit, true);
    assert.equal(store.inserted[0]?.metadata.context_parsed_at, NOW.toISOString());
  });

  it("uses a mocked Gemini title for the real item", async () => {
    const store = memoryStore();
    const response = await handleVoiceIngest(
      ingestRequest({
        title: REAL_TITLE,
        type: "task",
        source: "voice",
        client_id: "bsnap-gemini-1",
      }),
      store,
      NOW,
      { summarizeTitle: async () => GEMINI_TITLE },
    );
    assert.equal(response.status, 201);
    assert.equal(store.inserted[0]?.title, GEMINI_TITLE);
    assert.equal(store.inserted[0]?.content, REAL_TITLE);
  });

  it("leaves a short BabiSnap title unchanged", async () => {
    const store = memoryStore();
    await handleVoiceIngest(
      ingestRequest({ title: "ללכת לקניות", type: "task", source: "voice" }),
      store,
      NOW,
      { summarizeTitle: async () => GEMINI_TITLE },
    );
    assert.equal(store.inserted[0]?.title, "ללכת לקניות");
    assert.equal(store.inserted[0]?.content, "");
  });

  it("does not insert or change a redelivered client_id", async () => {
    const store = memoryStore();
    const body = {
      title: REAL_TITLE,
      type: "task",
      source: "voice",
      due_date: "2026-12-03",
      client_id: "bsnap-idem-1",
    };
    const first = await handleVoiceIngest(ingestRequest(body), store, NOW, {
      summarizeTitle: async () => GEMINI_TITLE,
    });
    const second = await handleVoiceIngest(
      ingestRequest({ ...body, title: "כותרת אחרת לגמרי שגם היא ארוכה מאוד ולא צריכה להישמר", due_time: "18:00" }),
      store,
      NOW,
      { summarizeTitle: async () => "כותרת אחרת" },
    );
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const replay = (await second.json()) as { task_id: string; due_at: string | null };
    assert.equal(replay.task_id, "task-1");
    assert.equal(store.inserted.length, 1);
    assert.equal(store.inserted[0]?.title, GEMINI_TITLE);
    assert.equal(store.inserted[0]?.content, REAL_TITLE);
    assert.match(store.inserted[0]?.dueAt ?? "", /2026-12-03T09:00:00\+02:00/);
  });
});

describe("deterministicItemTitle", () => {
  it("matches the existing topic method for known phrases", () => {
    assert.equal(deterministicItemTitle("מחר בבוקר לקנות חלב"), "לקנות חלב");
    assert.equal(deterministicItemTitle("תזכיר לי להתקשר למוסך מחר ב-10"), "להתקשר למוסך");
  });
});
