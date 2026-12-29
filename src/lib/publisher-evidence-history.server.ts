import { parse, type DefaultTreeAdapterMap } from "parse5";
import { SANAD_PUBLIC_USERNAME, telegramChannelId, verifyProbeChannelDestination } from "./publisher-evidence-channel.server";
import { riyadhClock } from "./digest.logic";

/** Same public parser semantics as #23, without sending or migrated schema imports. */
export class ChannelHistoryForbiddenError extends Error {
  readonly observed: ReadonlyMap<string, { messageId: number; opportunities: number }>;
  constructor(observed = new Map<string, { messageId: number; opportunities: number }>()) {
    super("Public channel history HTTP 403; digest recovery withheld");
    this.name = "ChannelHistoryForbiddenError";
    this.observed = new Map(observed);
  }
}

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type ChannelPost = { id: number; at: number; text: string };
export type ChannelReceipt = { messageId: number; opportunities: number };

function elements(node: Node): Element[] {
  return ("tagName" in node ? [node] : []).concat(
    "childNodes" in node ? node.childNodes.flatMap(elements) : [],
  );
}
function attr(node: Element, name: string) {
  return node.attrs.find((a) => a.name === name)?.value;
}
function hasClass(node: Element, name: string) {
  return (attr(node, "class") ?? "").split(/\s+/).includes(name);
}
function text(node: Node): string {
  if ("value" in node) return node.value;
  if ("tagName" in node && node.tagName === "br") return "\n";
  if ("tagName" in node && node.tagName === "img") return attr(node, "alt") ?? "";
  return "childNodes" in node ? node.childNodes.map(text).join("") : "";
}

/** Only top-level posts of the configured public channel, never quoted messages. */
export function parseChannelPage(html: string, username: string): ChannelPost[] {
  const widgets = elements(parse(html)).filter((e) => hasClass(e, "tgme_widget_message") && attr(e, "data-post"));
  if (!widgets.length) throw new Error("Channel history unavailable or unrecognized");
  const posts = widgets.map((widget) => {
    const link = attr(widget, "data-post") ?? "";
    const match = /^([A-Za-z0-9_]+)\/(\d+)$/.exec(link);
    const id = Number(match?.[2]);
    if (match?.[1]?.toLowerCase() !== username.toLowerCase() || !Number.isSafeInteger(id) || id <= 0) {
      throw new Error("Channel history post identity is invalid");
    }
    const children = elements(widget);
    // Telegram links the actual post timestamp via tgme_widget_message_date.
    const date = children.find((e) => hasClass(e, "tgme_widget_message_date"));
    const time = date && elements(date).find((e) => e.tagName === "time");
    const at = Date.parse(time ? attr(time, "datetime") ?? "" : "");
    if (!Number.isFinite(at)) throw new Error("Channel history timestamp is missing");
    const body = children.find((e) => hasClass(e, "tgme_widget_message_text"));
    return { id, at, text: body ? text(body).replace(/\u00a0/g, " ").trim() : "" };
  });
  if (new Set(posts.map((p) => p.id)).size !== posts.length) throw new Error("Ambiguous channel history");
  const ordered = posts.sort((a, b) => a.id - b.id);
  if (ordered.some((p, i) => i > 0 && p.at < ordered[i - 1]!.at)) {
    throw new Error("Channel history order is invalid");
  }
  return ordered;
}

/** The actual legacy/public header includes its Riyadh date and slot, not just a content hash. */
export function identifyReceipt(post: ChannelPost, slot: string): ChannelReceipt | null {
  const [year, month, day, period] = slot.split("-");
  const normalized = post.text.replace(/[\u200e\u200f\u061c]/g, "");
  if (period === "article") {
    return /^📚\s*مقال اليوم\s*\|\s*سند(?:\s|$)/.test(normalized) &&
      riyadhClock(new Date(post.at)).day === slot.slice(0, 10)
      ? { messageId: post.id, opportunities: 0 } : null;
  }
  if (period !== "morning" && period !== "evening") return null;
  const lines = normalized.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (!/^(?:📡\s*)?سند\s*\|\s*وظائف محاسبة بالسعودية(?:\s|$)/.test(lines[0] ?? "")) return null;
  const label = period === "morning" ? "التقرير الصباحي" : "التقرير المسائي";
  const date = day + "/" + month + "/" + year;
  if (!(lines[1] ?? "").includes(date) || !(lines[1] ?? "").includes(label)) return null;
  const count = /(?:^|\s)(\d+)\s+فرص(?:ة)?\s+جديدة(?:\s|$)/.exec(lines[2] ?? "");
  if (!count || !Number.isSafeInteger(Number(count[1]))) {
    throw new Error("A possible previously published digest requires reconciliation");
  }
  return { messageId: post.id, opportunities: Number(count[1]) };
}

async function publicUsername(): Promise<string> {
  const channel = telegramChannelId(process.env["TELEGRAM_CHANNEL_ID"]);
  if (channel.startsWith("@")) {
    if (channel.slice(1).toLowerCase() !== SANAD_PUBLIC_USERNAME.toLowerCase()) {
      throw new Error("Cannot verify public channel destination");
    }
    return SANAD_PUBLIC_USERNAME;
  }
  return (await verifyProbeChannelDestination()).username;
}

/**
 * Read-only view of visible public channel posts. Inability to cover the
 * oldest requested slot is UNKNOWN, not proof that it was never sent.
 * Every delivery path must additionally share the database claim; public
 * history alone cannot make an independent, uncoordinated writer atomic.
 */
/** Optional audit sink contains all visible primary headers per slot. It
 * never changes the conservative earliest-receipt replay guard. Continuing
 * multipart messages have a distinct header and are not duplicate roots. */
export async function readChannelReceipts(slots: string[], now: Date,
  audit?: Map<string, ChannelReceipt[]>,
): Promise<Map<string, ChannelReceipt>> {
  const receipts = new Map<string, ChannelReceipt>();
  if (!slots.length) return receipts;
  const username = await publicUsername();
  const earliest = Math.min(...slots.map((slot) => Date.parse(slot.slice(0, 10) + "T00:00:00+03:00")));
  if (!Number.isFinite(earliest)) throw new Error("Invalid slot history window");
  let before: number | undefined;
  for (let page = 0; page < 8; page++) {
    const url = new URL("https://t.me/s/" + username);
    if (before !== undefined) url.searchParams.set("before", String(before));
    let posts: ChannelPost[];
    try {
      const started = Date.now();
      const response = await fetch(url, {
        cache: "no-store", redirect: "error", headers: { "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 403) throw new ChannelHistoryForbiddenError(receipts);
      const date = Date.parse(response.headers.get("date") ?? "");
      const age = Number(response.headers.get("age") ?? "0");
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html") ||
          !Number.isFinite(date) || Math.abs(started - date) > 120_000 ||
          !Number.isFinite(age) || age < 0 || age > 120) throw new Error("Unverified page");
      const html = await response.text();
      if (html.length > 2_000_000) throw new Error("Oversized channel history");
      posts = parseChannelPage(html, username);
    } catch (error) {
      if (error instanceof ChannelHistoryForbiddenError) throw error;
      throw new Error("Public channel history could not be verified; digest recovery withheld");
    }
    const oldest = posts[0]!;
    if (posts.some((p) => p.at > now.getTime() + 5 * 60_000 || (before !== undefined && p.id >= before))) {
      throw new Error("Channel history pagination could not be verified; digest recovery withheld");
    }
    for (const post of posts) for (const slot of slots) {
      const receipt = identifyReceipt(post, slot);
      if (receipt && audit) {
        const previous = audit.get(slot) ?? [];
        if (!previous.some((entry) => entry.messageId === receipt.messageId)) {
          audit.set(slot, [...previous, receipt].sort((a, b) => a.messageId - b.messageId));
        }
      }
      if (receipt && (!receipts.has(slot) || receipts.get(slot)!.messageId > receipt.messageId)) receipts.set(slot, receipt);
    }
    if ((!audit && receipts.size === slots.length) || oldest.at < earliest) return receipts;
    before = oldest.id;
  }
  throw new Error("Channel history does not cover the requested slots; digest recovery withheld");
}
