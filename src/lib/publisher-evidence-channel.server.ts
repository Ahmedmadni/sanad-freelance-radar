import { createHash } from "node:crypto";

export const SANAD_PUBLIC_USERNAME = "Radar_4_Jobs";
export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function telegramChannelId(value: string | undefined): string {
  const id = value?.trim() ?? "";
  if (/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(id) || /^-100\d{5,}$/.test(id)) return id;
  throw new Error("Channel binding unavailable");
}

type Chat = { id?: number; type?: string; username?: string };
/** Telegram's getChat with a GET only. Never include a token, private identifier
 * or provider error in results/logs. No import of any sender. */
async function getChat(id: string): Promise<Chat> {
  const bot = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!bot || !/^\d+:[A-Za-z0-9_-]+$/.test(bot)) throw new Error("Channel binding unavailable");
  const url = new URL("https://api.telegram.org/bot" + bot + "/getChat");
  url.searchParams.set("chat_id", id);
  try {
    const response = await fetch(url, { method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) });
    const body = await response.json() as { ok?: boolean; result?: Chat };
    if (response.ok && body.ok === true && Number.isSafeInteger(body.result?.id)) return body.result!;
  } catch { /* Deliberately suppress provider error text. */ }
  throw new Error("Channel binding unavailable");
}

export async function verifyProbeChannelDestination(): Promise<{ chatId: string; username: typeof SANAD_PUBLIC_USERNAME }> {
  const channel = telegramChannelId(process.env["TELEGRAM_CHANNEL_ID"]);
  if (channel.startsWith("@") && channel.slice(1).toLowerCase() !== SANAD_PUBLIC_USERNAME.toLowerCase()) {
    throw new Error("Channel binding unavailable");
  }
  const chat = await getChat(channel);
  const id = String(chat.id);
  if (chat.type !== "channel" || !/^-100\d{5,}$/.test(id) ||
      chat.username?.toLowerCase() !== SANAD_PUBLIC_USERNAME.toLowerCase() ||
      (!channel.startsWith("@") && id !== channel)) throw new Error("Channel binding unavailable");
  return { chatId: id, username: SANAD_PUBLIC_USERNAME };
}

/** The legacy owner-alert destination may be a private chat, or could bypass
 * digest claims if misconfigured to the canonical channel. Never reveal it. */
export async function classifyOwnerAlertDestination(canonicalId?: string) {
  const target = process.env["TELEGRAM_CHAT_ID"]?.trim();
  if (!target) return "not-configured" as const;
  if (!canonicalId || !/^(?:-?\d{1,20}|@[a-zA-Z][a-zA-Z0-9_]{4,31})$/.test(target)) return "unverified" as const;
  try {
    const chat = await getChat(target);
    return String(chat.id) === canonicalId ? "canonical-channel" as const : "not-canonical-channel" as const;
  } catch {
    return "unverified" as const;
  }
}
