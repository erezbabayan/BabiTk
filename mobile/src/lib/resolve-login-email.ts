import { looksLikeEmail, normalizeLoginIdentifier } from "./login-aliases";
import { requireSupabase } from "./supabase";

/** Same identifier rules as the web login screen. */
export async function resolveLoginEmail(identifier: string): Promise<string> {
  const normalized = normalizeLoginIdentifier(identifier);
  if (!normalized) {
    throw new Error("יש להזין שם משתמש או אימייל");
  }
  if (looksLikeEmail(normalized)) {
    return normalized;
  }

  const supabase = requireSupabase();
  const { data, error } = await supabase.functions.invoke("resolve-login-email", {
    body: { identifier: normalized },
  });
  if (error) {
    throw new Error("לא ניתן לאמת את שם המשתמש. נסו שוב או השתמשו באימייל.");
  }
  const email =
    data && typeof data === "object" && typeof (data as { email?: unknown }).email === "string"
      ? (data as { email: string }).email
      : null;
  if (email && looksLikeEmail(email)) {
    return email.trim().toLowerCase();
  }
  throw new Error("שם משתמש או סיסמה שגויים");
}
