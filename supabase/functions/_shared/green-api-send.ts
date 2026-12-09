const DEFAULT_GREEN_URL = "https://api.greenapi.com";

export type GreenSendGateway = {
  instance_id: string;
  api_token: string;
  api_url?: string | null;
};

function greenUrl(gateway: GreenSendGateway, method: string): string {
  const base = (gateway.api_url ?? DEFAULT_GREEN_URL).replace(/\/$/, "") || DEFAULT_GREEN_URL;
  return `${base}/waInstance${gateway.instance_id}/${method}/${gateway.api_token}`;
}

export async function sendGreenApiText(
  gateway: GreenSendGateway | null,
  chatId: string,
  message: string,
): Promise<boolean> {
  if (!gateway?.instance_id || !gateway.api_token || !chatId.trim() || !message.trim()) {
    console.error("green-api send skipped", {
      hasInstance: Boolean(gateway?.instance_id),
      hasToken: Boolean(gateway?.api_token),
      hasChatId: Boolean(chatId.trim()),
      hasMessage: Boolean(message.trim()),
    });
    return false;
  }
  const response = await fetch(greenUrl(gateway, "sendMessage"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chatId, message }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.error("green-api send failed", response.status, body);
    return false;
  }
  return true;
}

export const CAPTURE_REACTION_EMOJI = "👍";

/**
 * True only for a real WhatsApp message id from Green-API. Synthetic ids minted
 * by BabiTk (`wa-<uuid>`, `green-<n>`) cannot be reacted to.
 */
export function isReactableWhatsAppMessageId(messageId: string | null | undefined): boolean {
  const id = (messageId ?? "").trim();
  if (!id) return false;
  if (/^green-\d+$/.test(id)) return false;
  if (/^wa-[0-9a-f-]{36}$/i.test(id)) return false;
  return true;
}

/** Green-API SendReaction: PUT a reaction emoji on one specific message. */
export async function sendGreenApiReaction(
  gateway: GreenSendGateway | null,
  chatId: string,
  idMessage: string,
  reaction: string,
): Promise<boolean> {
  if (!gateway?.instance_id || !gateway.api_token || !chatId.trim() || !idMessage.trim() || !reaction.trim()) {
    return false;
  }
  try {
    const response = await fetch(greenUrl(gateway, "sendReaction"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId, idMessage, reaction }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.error("green-api reaction failed", response.status, body.slice(0, 300));
      return false;
    }
    await response.text().catch(() => "");
    return true;
  } catch (error) {
    console.error("green-api reaction error", error instanceof Error ? error.message : String(error));
    return false;
  }
}

/**
 * Confirmation after new item(s) were opened in the inbox: react 👍 on the user's
 * incoming message instead of sending the «נפתחו…» text. If the reaction cannot
 * be sent (no real message id, Green-API error), fall back to the old text so the
 * user still gets a confirmation. Empty-item results ("קלטתי, אבל…") stay text.
 */
export async function sendCaptureConfirmation(
  gateway: GreenSendGateway | null,
  chatId: string,
  messageId: string | null | undefined,
  fallbackText: string,
  itemCount: number,
): Promise<"reaction" | "text" | "none"> {
  if (itemCount > 0 && isReactableWhatsAppMessageId(messageId)) {
    const reacted = await sendGreenApiReaction(
      gateway,
      chatId,
      (messageId ?? "").trim(),
      CAPTURE_REACTION_EMOJI,
    );
    if (reacted) return "reaction";
  }
  const sent = await sendGreenApiText(gateway, chatId, fallbackText);
  return sent ? "text" : "none";
}
