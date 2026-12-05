/**
 * Deno-safe re-export of Hebrew inbound parse for Edge Functions.
 * Relies on .ts extensions inside shared/ingest.
 */
export {
  buildSupabaseIngestRows,
  parseInboundText,
  layoutMetadataFromParsed,
  type InboundParsedFields,
  type IngestSourceType,
} from "../../../shared/ingest/supabaseIngestRows.ts";
export { withContextParsedAt, CONTEXT_PARSED_AT_KEY } from "../../../shared/ingest/contextParsedAt.ts";

export {
  normalizeItemPresentation,
  normalizeItemPresentationAsync,
  presentInboundRows,
  shouldKeepClientTitle,
  deterministicItemTitle,
} from "../../../shared/ingest/normalizeItemPresentation.ts";
