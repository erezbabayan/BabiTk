import { requireSupabase } from "./supabase";
import {
  parsePatCreateResponse,
  parsePatListResponse,
  type CreatePersonalAccessTokenResult,
  type PersonalAccessTokenItem,
} from "./personal-access-tokens-parsers";

export type { CreatePersonalAccessTokenResult, PersonalAccessTokenItem };
export { parsePatCreateResponse, parsePatListResponse };

async function invokeAccountPat(body: Record<string, unknown>): Promise<unknown> {
  const supabase = requireSupabase();
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) throw new Error("unauthorized");
  const { data, error } = await supabase.functions.invoke("account", {
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  });
  if (error) throw new Error("server");
  return data;
}

export async function listPersonalAccessTokens(): Promise<PersonalAccessTokenItem[]> {
  const data = await invokeAccountPat({ action: "pat_list" });
  return parsePatListResponse(data);
}

export async function createPersonalAccessToken(input: {
  name: string;
  expiresInDays?: number | null;
}): Promise<CreatePersonalAccessTokenResult> {
  const payload: Record<string, unknown> = {
    action: "pat_create",
    name: input.name.trim(),
  };
  if (typeof input.expiresInDays === "number" && Number.isInteger(input.expiresInDays)) {
    payload.expires_in_days = input.expiresInDays;
  }
  const data = await invokeAccountPat(payload);
  return parsePatCreateResponse(data);
}

export async function revokePersonalAccessToken(tokenId: string): Promise<void> {
  const data = await invokeAccountPat({ action: "pat_revoke", token_id: tokenId });
  if (!data || typeof data !== "object" || (data as Record<string, unknown>).ok !== true) {
    throw new Error("server");
  }
}
