/**
 * Notebook scan / WhatsApp image OCR → ONE note item.
 *
 * Why this exists: a scanned page used to be re-parsed by the web/mobile
 * `useIncomingContextParse` hook (the item had no `context_parsed_at`). The hook
 * split the page into many fragments, kept only the first one and wrote it over
 * the item, so the body was lost; a leading date line also became a past
 * `due_date` with a reminder and left stray "/ /" in the title.
 *
 * Rules for OCR items (kept here, no change to the shared parser):
 * - `content` is the full corrected OCR text (never split, never truncated);
 * - the title skips a leading date line and stray separators;
 * - no `due_date`, no `analysis.target_at/notify_at`, no recurrence (OCR text
 *   never creates a reminder); the page date is only stored in `metadata.page_date`;
 * - `metadata.context_parsed_at` is set so clients never re-parse the item.
 */

import { buildFormattedAnalysis } from "../../../shared/ingest/itemAnalysis.ts";
import type { StoredItemAnalysis } from "../../../shared/ingest/types.ts";
import { titleFromInboundText } from "./voice-text.ts";

export const SCAN_NOTE_FALLBACK_TITLE = "סריקה";
const MAX_TITLE_CHARS = 120;

/** `30/11/26`, `30.11.2026`, `30-11`, optionally followed by separators. */
const LEADING_DATE =
  /^[\s\-–*•·]*(\d{1,2})\s*([/.\-])\s*(\d{1,2})(?:\s*[/.\-]\s*(\d{4}|\d{2}))?(?!\d)(?!\s*%)[\s\-–:.,/]*/u;
const LEADING_SEPARATORS = /^[\s/\\.\-–—*•·:;,()[\]{}|_~]+/u;
const TRAILING_SEPARATORS = /[\s/\\.\-–—*:;,|_~]+$/u;
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export type ScanPageDate = {
  /** `YYYY-MM-DD`, only when day/month/year form a real calendar date. */
  iso: string;
  /** The date text exactly as OCR read it (e.g. `30/11/20`). */
  raw: string;
};

function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function firstNonEmptyLineIndex(lines: string[]): number {
  return lines.findIndex((line) => line.trim().length > 0);
}

/**
 * Reads a date at the very start of the first non-empty line. Returns the date
 * (or null when the date is not a real calendar date) and the rest of that line.
 */
export function readLeadingPageDate(
  firstLine: string,
  now: Date = new Date(),
): { date: ScanPageDate | null; rest: string } | null {
  const match = LEADING_DATE.exec(firstLine);
  if (!match) return null;
  const day = Number(match[1]);
  const separator = match[2];
  const month = Number(match[3]);
  const yearText = match[4];
  const rest = firstLine.slice(match[0].length);
  // A day/month without a year is only a date when it is the whole line
  // ("30/11"). "10-12 אנשים" or "3/4 כוס" in a list must stay text.
  if (!yearText && (separator === "-" || rest.trim().length > 0)) return null;
  const year = yearText
    ? yearText.length === 2
      ? 2000 + Number(yearText)
      : Number(yearText)
    : now.getUTCFullYear();
  if (!isRealDate(year, month, day)) return { date: null, rest: firstLine };
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { date: { iso, raw: match[0].trim().replace(/[\s\-–:.,/]+$/u, "") }, rest };
}

/** OCR "unsure" markers are for the body, not the title: `[?]` is dropped, `[a|b]` keeps the first reading. */
function stripUnsureMarkers(line: string): string {
  return line
    .replace(/\[\s*\?\s*\]/g, " ")
    .replace(/\[([^\]|\n]*)\|[^\]\n]*\]/g, "$1")
    .replace(/\s{2,}/g, " ");
}

function cleanTitleLine(line: string): string {
  return stripUnsureMarkers(line).replace(LEADING_SEPARATORS, "").replace(TRAILING_SEPARATORS, "").trim();
}

/** Title + page date from the corrected OCR text. Never returns an empty title. */
export function scanNoteTitleAndDate(
  text: string,
  options: { fallbackTitle?: string; now?: Date } = {},
): { title: string; pageDate: ScanPageDate | null } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const firstIndex = firstNonEmptyLineIndex(lines);
  let pageDate: ScanPageDate | null = null;
  let titleCandidates = lines;

  if (firstIndex >= 0) {
    const leading = readLeadingPageDate(lines[firstIndex] ?? "", options.now);
    if (leading?.date) {
      pageDate = leading.date;
      titleCandidates = [
        leading.rest,
        ...lines.slice(firstIndex + 1),
      ];
    }
  }

  for (const line of titleCandidates) {
    const cleaned = cleanTitleLine(line);
    if (cleaned && HAS_LETTER_OR_DIGIT.test(cleaned)) {
      return { title: cleaned.slice(0, MAX_TITLE_CHARS), pageDate };
    }
  }
  const fallback = cleanTitleLine(options.fallbackTitle ?? "");
  return {
    title: (fallback && HAS_LETTER_OR_DIGIT.test(fallback)
      ? fallback
      : SCAN_NOTE_FALLBACK_TITLE
    ).slice(0, MAX_TITLE_CHARS),
    pageDate,
  };
}

/** Keeps the parse analysis for display, but removes any reminder timing. */
export function analysisWithoutSchedule(analysis: unknown): StoredItemAnalysis | undefined {
  if (!analysis || typeof analysis !== "object") return undefined;
  const stripped = {
    ...(analysis as StoredItemAnalysis),
    target_at: null,
    notify_at: null,
  } as StoredItemAnalysis;
  stripped.formatted = buildFormattedAnalysis(stripped);
  return stripped;
}

export type ScanNoteFields = {
  title: string;
  content: string;
  is_actionable: false;
  due_date: null;
  tags: string[];
  /** Merge into the item metadata. Contains `context_parsed_at` and `page_date`. */
  metadata: Record<string, unknown>;
};

/**
 * @param correctedText full corrected OCR text (the whole page).
 * @param parsed optional result of the shared inbound parse; only its tags and
 *   analysis are reused (timing is removed). Its title/content/due are ignored.
 */
export function buildScanNoteFields(params: {
  correctedText: string;
  fallbackTitle?: string;
  parsed?: { tags?: string[]; analysis?: unknown } | null;
  now?: Date;
}): ScanNoteFields {
  const now = params.now ?? new Date();
  const content = params.correctedText.trim();
  const { title, pageDate } = scanNoteTitleAndDate(content, {
    fallbackTitle: params.fallbackTitle ?? titleFromInboundText(content),
    now,
  });
  const analysis = analysisWithoutSchedule(params.parsed?.analysis);
  return {
    title,
    content,
    is_actionable: false,
    due_date: null,
    tags: params.parsed?.tags ?? [],
    metadata: {
      context_parsed_at: now.toISOString(),
      ...(pageDate ? { page_date: pageDate.iso, page_date_raw: pageDate.raw } : {}),
      ...(analysis ? { analysis } : {}),
    },
  };
}

type ScanParsed = { tags?: string[]; analysis?: unknown } | null;

/** Row update for a pending WhatsApp image once its OCR text is ready. */
export function imageOcrItemUpdate(params: {
  existingMetadata: Record<string, unknown> | null | undefined;
  correctedText: string;
  rawText: string;
  fallbackTitle?: string;
  engine?: string;
  parsed?: ScanParsed;
  now?: Date;
}): {
  title: string;
  content: string;
  is_actionable: false;
  due_date: null;
  tags: string[];
  last_interacted_at: string;
  metadata: Record<string, unknown>;
} {
  const now = params.now ?? new Date();
  const scan = buildScanNoteFields({
    correctedText: params.correctedText,
    fallbackTitle: params.fallbackTitle,
    parsed: params.parsed,
    now,
  });
  return {
    title: scan.title,
    content: scan.content,
    is_actionable: scan.is_actionable,
    due_date: scan.due_date,
    tags: scan.tags,
    last_interacted_at: now.toISOString(),
    metadata: {
      ...(params.existingMetadata && typeof params.existingMetadata === "object"
        ? params.existingMetadata
        : {}),
      source: "image",
      raw_transcription: params.rawText,
      corrected_transcription: scan.content,
      ...(params.engine ? { vision_engine: params.engine } : {}),
      ...scan.metadata,
    },
  };
}

/** Metadata of the "ממתין לסריקה" placeholder: already parsed, clients keep hands off. */
export function pendingImageItemMetadata(
  message: { messageId: string; chatId: string },
  now: Date = new Date(),
): Record<string, unknown> {
  return {
    source: "image",
    whatsapp_message_id: message.messageId,
    chat_id: message.chatId,
    context_parsed_at: now.toISOString(),
  };
}
