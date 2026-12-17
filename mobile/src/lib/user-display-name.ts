/** Shown when the signed-in account has no name and no email. */
export const GENERIC_SIGNED_IN_NAME = "משתמש";

export type SignedInUserMetadata = {
  first_name?: unknown;
  last_name?: unknown;
  full_name?: unknown;
  name?: unknown;
} | null;

export type SignedInUserIdentity = {
  email?: string | null;
  user_metadata?: SignedInUserMetadata;
} | null | undefined;

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Name shown for the signed-in account:
 * first + last, then full_name or name, then email, then «משתמש».
 */
export function resolveSignedInDisplayName(user: SignedInUserIdentity): string {
  const metadata = user?.user_metadata ?? undefined;
  const combined = [textValue(metadata?.first_name), textValue(metadata?.last_name)]
    .filter((part) => part.length > 0)
    .join(" ")
    .trim();
  if (combined) return combined;

  const named = textValue(metadata?.full_name) || textValue(metadata?.name);
  if (named) return named;

  const email = textValue(user?.email);
  if (email) return email;

  return GENERIC_SIGNED_IN_NAME;
}

/** Email under the name, omitted when it is missing or already the name. */
export function signedInEmailDetail(
  displayName: string,
  email: string | null | undefined,
): string | null {
  const trimmed = textValue(email);
  if (!trimmed || trimmed === displayName.trim()) return null;
  return trimmed;
}
