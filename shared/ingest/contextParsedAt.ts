/** Set on an item after the shared ingest parser has already run. */
export const CONTEXT_PARSED_AT_KEY = "context_parsed_at";

/** Stamp ingest metadata so web/mobile `useIncomingContextParse` will not re-parse. */
export function withContextParsedAt(
  metadata: Record<string, unknown> = {},
  now: Date = new Date(),
): Record<string, unknown> {
  return {
    ...metadata,
    [CONTEXT_PARSED_AT_KEY]: now.toISOString(),
  };
}

export function hasContextParsedAt(metadata: unknown): boolean {
  return Boolean(
    metadata &&
      typeof metadata === "object" &&
      CONTEXT_PARSED_AT_KEY in (metadata as Record<string, unknown>),
  );
}
