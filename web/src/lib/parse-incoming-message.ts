import {
  incomingParseMetadata,
  parseIncomingMessage,
  parsedItemInsertFields,
  CONTEXT_PARSED_AT_KEY,
  type ParseIncomingOptions,
} from "../../../shared/ingest/parseIncomingMessage";
import {
  contextParsePatch as buildContextParsePatch,
  itemNeedsContextParse as itemNeedsSharedContextParse,
  isExplicitVoiceItem,
  keepVoiceTags,
  resolveAllowedTagNames,
} from "../../../shared/ingest/contextParse";
import { needsVoiceTranscription } from "./voice-text";
import type { MindtaskerItem } from "../types";

export {
  incomingParseMetadata,
  parseIncomingMessage,
  parsedItemInsertFields,
  CONTEXT_PARSED_AT_KEY,
  isExplicitVoiceItem,
  keepVoiceTags,
  resolveAllowedTagNames,
};

export function clientTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Jerusalem";
  } catch {
    return "Asia/Jerusalem";
  }
}

export function itemNeedsContextParse(
  item: Pick<MindtaskerItem, "title" | "content" | "tags" | "metadata" | "created_at"> & {
    due_date?: string | null;
  },
): boolean {
  return itemNeedsSharedContextParse(item, {
    isPlaceholder: needsVoiceTranscription,
  });
}

export function contextParsePatch(
  item: Pick<MindtaskerItem, "title" | "content" | "metadata"> & {
    tags?: string[] | null;
    due_date?: string | null;
  },
  allowedTags?: string[],
  now = new Date(),
): Partial<MindtaskerItem> | null {
  const patch = buildContextParsePatch(item, {
    allowedTags: resolveAllowedTagNames(allowedTags),
    timezone: clientTimezone(),
    now,
  } satisfies ParseIncomingOptions);
  if (!patch) return null;
  return {
    title: patch.title,
    content: patch.content,
    is_actionable: patch.is_actionable,
    due_date: patch.due_date,
    tags: patch.tags,
    metadata: patch.metadata,
  };
}
