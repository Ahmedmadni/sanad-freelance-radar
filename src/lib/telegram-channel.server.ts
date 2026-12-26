/** All public opportunities and articles belong to this owner-approved channel.
 * A syntactically valid but wrong channel must never count as delivery. */
export const SANAD_PUBLIC_USERNAME = "Radar_4_Jobs";

export function telegramChannelId(value: string | undefined): string {
  const id = value?.trim() ?? "";
  if (/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(id) || /^-100\d{5,}$/.test(id)) return id;
  throw new Error("أضف TELEGRAM_CHANNEL_ID كمعرّف قناة عام @username أو معرّف رقمي -100... في أسرار Cloud");
}

export type VerifiedTelegramChannel = { chatId: string; username: typeof SANAD_PUBLIC_USERNAME };
export type TelegramDeliveryReceipt = { chatId: string; messageId: number; date: number };
type TelegramChat = { id?: number; type?: string; username?: string };

function canonicalChat(chat: TelegramChat | undefined): chat is Required<TelegramChat> {
  return !!chat && Number.isSafeInteger(chat.id) && /^-100\d{5,}$/.test(String(chat.id)) &&
    chat.type === "channel" && chat.username?.toLowerCase() === SANAD_PUBLIC_USERNAME.toLowerCase();
}

function botToken() {
  const bot = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!bot) throw new Error("TELEGRAM_BOT_TOKEN غير مهيأ على الخادم");
  return bot;
}

/** Telegram getChat is a read-only identity check; no test message is sent. */
export async function verifyTelegramChannelDestination(): Promise<VerifiedTelegramChannel> {
  const channel = telegramChannelId(process.env["TELEGRAM_CHANNEL_ID"]);
  if (channel.startsWith("@") && channel.slice(1).toLowerCase() !== SANAD_PUBLIC_USERNAME.toLowerCase()) {
    throw new Error("Configured Telegram channel is not @Radar_4_Jobs");
  }
  const bot = botToken();
  try {
    const response = await fetch("https://api.telegram.org/bot" + bot + "/getChat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: channel }), signal: AbortSignal.timeout(8000),
    });
    const body = await response.json() as { ok?: boolean; result?: TelegramChat };
    if (response.ok && body.ok === true && canonicalChat(body.result) &&
      (channel.startsWith("@") || String(body.result.id) === channel)) {
      return { chatId: String(body.result.id), username: SANAD_PUBLIC_USERNAME };
    }
  } catch { /* Never leak a bot token or raw Telegram response in a diagnostic. */ }
  throw new Error("Cannot verify the configured Telegram channel as @Radar_4_Jobs");
}

function validateText(text: string) {
  if (!text || text.length > 4096) throw new Error("حجم رسالة القناة غير صالح");
}

/** Resolve the read-only target before a caller persists dispatch intent.
 * The returned sender is bound to that numeric channel, not a mutable alias. */
export async function prepareTelegramChannelSender(requiredChatId?: string) {
  const destination = await verifyTelegramChannelDestination();
  if (requiredChatId !== undefined && destination.chatId !== requiredChatId) {
    throw new Error("Verified Telegram channel changed since shared cutover approval");
  }
  const bot = botToken();
  return { post: (text: string) => sendVerifiedTelegram(text, destination, bot) };
}

export async function postTelegramChannel(text: string, requiredChatId?: string): Promise<TelegramDeliveryReceipt> {
  validateText(text);
  return (await prepareTelegramChannelSender(requiredChatId)).post(text);
}

async function sendVerifiedTelegram(text: string, destination: VerifiedTelegramChannel, bot: string): Promise<TelegramDeliveryReceipt> {
  validateText(text);
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response;
    try {
      response = await fetch("https://api.telegram.org/bot" + bot + "/sendMessage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: destination.chatId,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      // A timeout may have occurred after acceptance. Do not retry here.
      throw new Error("Telegram delivery acknowledgement unavailable; reconcile before replay");
    }
    const body = await response.json().catch(() => ({})) as {
      ok?: boolean;
      result?: { message_id?: number; date?: number; chat?: TelegramChat };
      parameters?: { retry_after?: number };
    };
    if (response.ok && body.ok === true) {
      const receipt = body.result;
      if (!receipt || !Number.isSafeInteger(receipt.message_id) || receipt.message_id! <= 0 ||
        !Number.isSafeInteger(receipt.date) || receipt.date! <= 0 ||
        receipt.chat?.type !== "channel" || !Number.isSafeInteger(receipt.chat.id) ||
        String(receipt.chat.id) !== destination.chatId ||
        (receipt.chat.username !== undefined && receipt.chat.username.toLowerCase() !== SANAD_PUBLIC_USERNAME.toLowerCase())) {
        // OK alone is not evidence of delivery to the intended channel.
        throw new Error("Telegram delivery acknowledgement missing or wrong destination; reconcile before replay");
      }
      return { chatId: destination.chatId, messageId: receipt.message_id!, date: receipt.date! };
    }
    if (response.status === 429 && attempt < 2) {
      const retry = Math.min(30, Math.max(1, body.parameters?.retry_after ?? 3));
      await new Promise((resolve) => setTimeout(resolve, retry * 1000));
      continue;
    }
    if (response.status === 400 || response.status === 403) {
      throw new Error("تعذر النشر في القناة؛ تأكد من المعرّف وأن البوت مشرف بصلاحية نشر الرسائل");
    }
    throw new Error("فشل إرسال تقرير القناة، HTTP " + response.status);
  }
  throw new Error("Telegram delivery acknowledgement unavailable");
}
