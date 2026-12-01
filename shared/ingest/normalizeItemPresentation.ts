import { stripTemporalPhrases } from "./hebrewDates.ts";
import { deriveTaskContent, summarizeTopicTitle } from "./taskPresentation.ts";

/** Keep a typed or already-short title at or under this size. */
export const SHORT_TITLE_MAX_WORDS = 8;
export const SHORT_TITLE_MAX_CHARS = 50;
/** Clamp for a generated title (Gemini or fallback cut). Topic method has its own clamp. */
export const GENERATED_TITLE_MAX_WORDS = 8;

export type ItemTitleSource = "client" | "gemini" | "topic" | "fallback";

export interface ItemPresentation {
  title: string;
  content: string;
  titleSource: ItemTitleSource;
}

export type ItemTitleSummarizer = (transcript: string) => Promise<string | null>;

export interface NormalizeItemPresentationInput {
  /** Full original wording (transcript, WhatsApp body, or typed capture). */
  sourceText: string;
  title?: string;
  content?: string;
  /** Optional server-side summarizer (Gemini). Must not throw. */
  summarize?: ItemTitleSummarizer | null;
}

function wordList(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

export function wordCount(text: string): number {
  return wordList(text).length;
}

export function cutAtWordBoundary(text: string, maxWords = GENERATED_TITLE_MAX_WORDS): string {
  const words = wordList(text);
  if (words.length <= maxWords) return words.join(" ");
  return words.slice(0, maxWords).join(" ");
}

export function clampSummarizedTitle(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const line = raw
    .replace(/^[«»""״׳'\s]+|[«»""״׳'\s]+$/g, "")
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0) ?? "";
  const cleaned = line.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cutAtWordBoundary(cleaned, GENERATED_TITLE_MAX_WORDS);
}

/**
 * A short client title (typed or already summarized) is kept as-is.
 * Long titles, empty titles, leftover time phrases, or a leading «משימות ל» are refined.
 */
export function shouldKeepClientTitle(title: string): boolean {
  const t = title.trim();
  if (!t) return false;
  if (wordCount(t) > SHORT_TITLE_MAX_WORDS || t.length > SHORT_TITLE_MAX_CHARS) return false;
  if (/^(?:רשימת\s+)?משימות\s+ל|^(?:רשימת\s+משימות|משימות|משימה\s+ל)(?:\s|$)/u.test(t)) {
    return false;
  }
  // Only obvious schedule words. Do not treat digits in a short title (e.g. a gate code) as a time.
  // Avoid \\b — it does not mark Hebrew letter boundaries.
  return !/(?:^|\s)(?:מחרתיים|ממחרתיים|מחר|היום|הערב|הבוקר|בערב|בבוקר|בצהריים|בצהרים|בלילה|ביום\s+|יום\s+(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)|בעוד|בשעה|ב-\d)(?=\s|$|[,.!?])|\d{1,2}[:.]\d{2}/u.test(t);
}

/** Deterministic BabiTk topic title: summarizeTopicTitle, then a start-of-text word cut. */
export function deterministicItemTitle(sourceText: string): string {
  const trimmed = sourceText.trim();
  if (!trimmed) return "";
  const topic = summarizeTopicTitle(trimmed);
  if (topic) return topic;
  const cleaned = stripTemporalPhrases(trimmed) || trimmed;
  return cutAtWordBoundary(cleaned) || cutAtWordBoundary(trimmed);
}

export function normalizeItemPresentation(
  input: NormalizeItemPresentationInput,
): ItemPresentation {
  const original = (input.sourceText || input.content || input.title || "").trim();
  const clientTitle = (input.title || "").trim();
  const existingContent = (input.content || "").trim();

  if (shouldKeepClientTitle(clientTitle)) {
    return {
      title: clientTitle,
      content: deriveTaskContent(original || clientTitle, clientTitle, existingContent, original || clientTitle),
      titleSource: "client",
    };
  }

  const topic = deterministicItemTitle(original || clientTitle);
  if (topic) {
    return {
      title: topic,
      content: deriveTaskContent(original, topic, existingContent, original),
      titleSource: "topic",
    };
  }

  const fallback = cutAtWordBoundary(original || clientTitle) || clientTitle || "פריט חדש";
  return {
    title: fallback,
    content: deriveTaskContent(original || fallback, fallback, existingContent, original || fallback),
    titleSource: "fallback",
  };
}

/**
 * Same presentation rule, with an optional Gemini (or test) summarizer first.
 * Failures must not throw: the deterministic BabiTk topic title is the fallback.
 */
export async function normalizeItemPresentationAsync(
  input: NormalizeItemPresentationInput,
): Promise<ItemPresentation> {
  const original = (input.sourceText || input.content || input.title || "").trim();
  const clientTitle = (input.title || "").trim();
  const existingContent = (input.content || "").trim();

  if (shouldKeepClientTitle(clientTitle)) {
    return normalizeItemPresentation(input);
  }

  if (input.summarize && original) {
    try {
      const clamped = clampSummarizedTitle(await input.summarize(original));
      if (clamped) {
        return {
          title: clamped,
          content: deriveTaskContent(original, clamped, existingContent, original),
          titleSource: "gemini",
        };
      }
    } catch {
      // Fail soft: deterministic title below.
    }
  }

  return normalizeItemPresentation(input);
}

/** Apply the same title/content rule to parsed ingest rows; never touches due_date. */
export async function presentInboundRows<T extends { title: string; content: string }>(
  sourceText: string,
  rows: T[],
  summarize?: ItemTitleSummarizer | null,
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const full = sourceText.trim();
  const single = rows.length === 1;
  const out: T[] = [];
  for (const row of rows) {
    const presented = await normalizeItemPresentationAsync({
      sourceText: single ? full || row.content || row.title : row.content || row.title,
      title: row.title,
      content: row.content,
      summarize,
    });
    out.push({ ...row, title: presented.title, content: presented.content });
  }
  return out;
}
