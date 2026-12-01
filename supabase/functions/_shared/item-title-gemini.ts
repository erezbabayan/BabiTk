import { readRuntimeEnv } from "./runtime-env.ts";

/** Same free-tier Flash-Lite default as OCR proofread (GEMINI_PARSE_MODEL). */
export const INGEST_TITLE_GEMINI_MODEL_DEFAULT = "gemini-3.1-flash-lite";
export const INGEST_TITLE_GEMINI_TIMEOUT_MS = 2_500;
export const INGEST_TITLE_GEMINI_ENV = "INGEST_TITLE_GEMINI";

const TITLE_PROMPT =
  "כתוב כותרת קצרה בעברית למשימה, עד 8 מילים. רק עיקר המשימה, בלי ביטויי זמן או תאריך, בלי מילות פתיחה כמו «משימות ל», בלי מירכאות ובלי הסבר.";

export function ingestTitleGeminiEnabled(
  raw: string | undefined | null = readRuntimeEnv(INGEST_TITLE_GEMINI_ENV),
): boolean {
  if (raw == null || raw.trim() === "") return true;
  const value = raw.trim().toLowerCase();
  if (value === "1" || value === "true" || value === "yes" || value === "on") return true;
  if (value === "0" || value === "false" || value === "no" || value === "off") return false;
  return true;
}

export function ingestTitleGeminiModel(): string {
  return readRuntimeEnv("GEMINI_PARSE_MODEL") || INGEST_TITLE_GEMINI_MODEL_DEFAULT;
}

function textFromGemini(payload: unknown): string {
  const record = payload as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
  } | null;
  const parts = record?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("")
    .trim();
}

function isSoftQuotaFailure(status: number, bodyText: string): boolean {
  if (status === 429) return true;
  return /resource.?exhausted|quota|rate.?limit|high demand|overloaded/i.test(bodyText);
}

/**
 * Free-tier Gemini title summary. Returns null on disable, missing key, timeout,
 * 429/quota, or any other error so ingest can fall back without failing.
 */
export async function summarizeItemTitleWithGemini(
  transcript: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<string | null> {
  const text = transcript.trim();
  if (!text) return null;
  if (!ingestTitleGeminiEnabled()) return null;
  const key = readRuntimeEnv("GEMINI_API_KEY");
  if (!key) return null;

  const model = ingestTitleGeminiModel();
  const timeoutMs = options?.timeoutMs ?? INGEST_TITLE_GEMINI_TIMEOUT_MS;
  const doFetch = options?.fetchImpl ?? fetch;
  try {
    const response = await doFetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `${TITLE_PROMPT}\n\n${text}` }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 64 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    const raw = await response.text().catch(() => "");
    if (!response.ok) {
      if (isSoftQuotaFailure(response.status, raw)) return null;
      return null;
    }
    let payload: unknown = null;
    try {
      payload = raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
    const out = textFromGemini(payload);
    return out || null;
  } catch {
    return null;
  }
}
