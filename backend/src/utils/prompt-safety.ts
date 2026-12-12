/**
 * Helpers for embedding user-controlled values (tag names, learned cue text) in a
 * system prompt. They make sure a value stays a single, short, inert line, so it
 * cannot start a new instruction block, close a quoted string or inject markup.
 */

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu;
const PROMPT_VALUE_MAX_LENGTH = 80;

/** Single-line, control-char-free, length-capped value for use inside a prompt list. */
export function sanitizePromptValue(
  value: string,
  maxLength: number = PROMPT_VALUE_MAX_LENGTH,
): string {
  const singleLine = String(value ?? "")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
  return singleLine.length > maxLength
    ? singleLine.slice(0, maxLength).trimEnd()
    : singleLine;
}

/** Like sanitizePromptValue, and also neutralises double quotes (used inside "..." in prompts). */
export function sanitizeQuotedPromptValue(
  value: string,
  maxLength: number = PROMPT_VALUE_MAX_LENGTH,
): string {
  return sanitizePromptValue(value, maxLength).replace(/"/g, "'");
}
