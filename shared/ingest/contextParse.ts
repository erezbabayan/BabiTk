import {
  CONTEXT_PARSED_AT_KEY,
  hasContextParsedAt,
} from "./contextParsedAt";
import {
  parseIncomingMessage,
  parsedItemInsertFields,
  type ParseIncomingOptions,
} from "./parseIncomingMessage";
import { DEFAULT_TAG_NAMES } from "./defaultTags";

export { CONTEXT_PARSED_AT_KEY, hasContextParsedAt } from "./contextParsedAt";

const RECENT_MS = 72 * 60 * 60 * 1000;

export type ContextParseItem = {
  title?: string | null;
  content?: string | null;
  tags?: string[] | null;
  metadata?: unknown;
  created_at?: string | null;
  due_date?: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** Prefer the original transcript over a title/body that already had times stripped. */
export function sourceTextForContextParse(item: ContextParseItem): string {
  const meta = asRecord(item.metadata);
  const fromTranscript = firstNonEmptyString(
    meta?.corrected_transcription,
    meta?.whisper_transcription,
    meta?.raw_text,
  );
  if (fromTranscript) return fromTranscript;
  return `${item.title ?? ""}\n${item.content ?? ""}`.trim();
}

export function isExplicitVoiceItem(metadata: unknown): boolean {
  return asRecord(metadata)?.voice_explicit === true;
}

/** True when ingest (or an earlier hook run) already finished parsing this item. */
export function isAlreadyContextParsed(metadata: unknown): boolean {
  return hasContextParsedAt(metadata) || isExplicitVoiceItem(metadata);
}

export function preserveExistingDueDate(
  existing: string | null | undefined,
  parsed: string | null,
): string | null {
  if (typeof parsed === "string" && parsed.trim()) return parsed;
  if (typeof existing === "string" && existing.trim()) return existing;
  return null;
}

export function resolveAllowedTagNames(names: string[] | null | undefined): string[] {
  const cleaned = (names ?? []).map((name) => name.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : [...DEFAULT_TAG_NAMES];
}

/** Device voice items may arrive with chosen tags; keep them when re-parsing. */
export function keepVoiceTags(
  metadata: unknown,
  existing: readonly string[] | null | undefined,
  parsed: readonly string[],
): string[] {
  const isVoice = asRecord(metadata)?.source === "voice";
  if (!isVoice || !existing?.length) return [...parsed];
  return Array.from(new Set([...existing, ...parsed]));
}

export function itemNeedsContextParse(
  item: ContextParseItem,
  options?: {
    now?: Date;
    isPlaceholder?: (title: string, content: string) => boolean;
  },
): boolean {
  if (isAlreadyContextParsed(item.metadata)) return false;
  if (options?.isPlaceholder?.(item.title ?? "", item.content ?? "")) return false;
  if (!sourceTextForContextParse(item)) return false;
  const created = Date.parse(item.created_at ?? "");
  const now = options?.now ?? new Date();
  if (Number.isFinite(created) && now.getTime() - created > RECENT_MS) {
    return false;
  }
  return true;
}

export type ContextParsePatch = {
  title: string;
  content: string;
  is_actionable: boolean;
  due_date: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
};

export function contextParsePatch(
  item: ContextParseItem,
  options: ParseIncomingOptions = {},
): ContextParsePatch | null {
  const now = options.now ?? new Date();
  const text = sourceTextForContextParse(item);
  if (!text) return null;
  const parsed = parseIncomingMessage(text, {
    allowedTags: resolveAllowedTagNames(options.allowedTags),
    timezone: options.timezone ?? "Asia/Jerusalem",
    locale: options.locale ?? "he-IL",
    now,
  })[0];
  if (!parsed) return null;
  const extraMeta = asRecord(item.metadata) ?? {};
  const fields = parsedItemInsertFields(parsed, extraMeta, now);
  return {
    title: fields.title,
    content: fields.content,
    is_actionable: fields.is_actionable,
    due_date: preserveExistingDueDate(item.due_date, fields.due_date),
    tags: keepVoiceTags(item.metadata, item.tags, fields.tags),
    metadata: fields.metadata,
  };
}
