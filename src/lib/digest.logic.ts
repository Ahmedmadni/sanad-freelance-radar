import type { Opportunity } from "./opportunities";

export type RadarFrequency = 1 | 2;

export type DigestEntry = Pick<Opportunity,
  "id" | "title" | "platform" | "url" | "description" |
  "budgetMin" | "budgetMax" | "budgetCurrency"> & {
  employment?: Opportunity["employment"] | undefined;
  workMode?: Opportunity["workMode"] | undefined;
};

export type DigestPart = { text: string; ids: string[] };

export function riyadhClock(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    day: [value("year"), value("month"), value("day")].join("-"),
    hour: Number(value("hour")),
  };
}

/**
 * The scheduled GitHub job fires around 08:07/20:07 Riyadh with a 09:07/21:07
 * fallback. A late GitHub invocation can still complete its missing slot.
 */
export function dueDigestSlot(now: Date, frequency: RadarFrequency): string | null {
  const { day, hour } = riyadhClock(now);
  if (hour < 8) return null;
  if (hour >= 20) return frequency === 2 ? day + "-evening" : null;
  return day + "-morning";
}

/**
 * GitHub scheduled jobs are best-effort and can be delayed or skipped.
 * Recover all unconfirmed report slots from yesterday and today. This lets
 * an early-morning job deliver yesterday's missing evening report, rather
 * than silently treating the run as "outside-window".
 * Slots are oldest-first so jobs collected since the last report aren't lost.
 */
export function recoverableDigestSlots(now: Date, frequency: RadarFrequency): string[] {
  const { day, hour } = riyadhClock(now);
  const previous = new Date(day + "T12:00:00Z");
  previous.setUTCDate(previous.getUTCDate() - 1);
  const yesterday = previous.toISOString().slice(0, 10);
  const slots = [yesterday + "-morning"];
  if (frequency === 2) slots.push(yesterday + "-evening");
  if (hour >= 8) slots.push(day + "-morning");
  if (frequency === 2 && hour >= 20) slots.push(day + "-evening");
  return slots;
}

/**
 * Check the database checkpoint before expensive source collection.
 * A sent report needs no more scanning; a currently sending report must not
 * race another Telegram publication. Stale/failed runs can be retried.
 */
export function digestSlotGate(
  existing: { status: string; started_at: string | null; message_count?: number; dispatch_started?: boolean } | null,
  now: Date,
): "already-handled" | "in-progress" | null {
  if (existing && ["sent", "empty", "observed"].includes(existing.status)) return "already-handled";
  // A crash after Telegram accepted a request but before its DB update is
  // ambiguous. Do not automatically replay a partial or uncertain delivery.
  if (existing?.dispatch_started || (existing?.message_count ?? 0) > 0) return "in-progress";
  if (existing?.status !== "sending" || !existing.started_at) return null;
  const elapsed = now.getTime() - new Date(existing.started_at).getTime();
  return Number.isFinite(elapsed) && elapsed >= -60_000 && elapsed < 30 * 60_000
    ? "in-progress"
    : null;
}


/** Escape both Telegram HTML content and quoted link attributes from external feeds. */
export function escapeTelegramHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'",
  "&apos;": "'", "&nbsp;": " ", "&ndash;": "–", "&mdash;": "—",
  "&hellip;": "…", "&laquo;": "«", "&raquo;": "»",
};

/** Clean source markup/entities (e.g. &ndash;, **bold**) before Telegram HTML escaping. */
function tidy(value: string | undefined | null): string {
  return (value ?? "")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|ndash|mdash|hellip|laquo|raquo);|&#39;/g,
      (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const point = Number(code);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
    })
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(value: string, limit: number): string {
  if (limit <= 0) return "";
  const chars = Array.from(tidy(value));
  return chars.length > limit ? chars.slice(0, Math.max(0, limit - 1)).join("") + "…" : chars.join("");
}

function publicLink(value: string): string | null {
  const raw = tidy(value);
  // Refuse unsafe links and overly long URLs instead of creating broken HTML
  // or slicing a link after it has been placed inside an anchor tag.
  if (!raw || raw.length > 1800) return null;
  try {
    const url = new URL(raw);
    if ((url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password) return url.toString();
  } catch {
    // Bad input from an external source: still publish the opportunity.
  }
  return null;
}

function amount(value: number): string {
  return Number.isFinite(value) ? Math.max(0, value).toLocaleString("en-US", {
    maximumFractionDigits: 0,
  }) : "0";
}

function entryLine(
  item: DigestEntry, rank: number, titleLength = 104,
  descriptionLength = 118, withLink = true,
): string {
  const title = escapeTelegramHtml(clip(item.title || "فرصة عمل", titleLength));
  const source = escapeTelegramHtml(clip(item.platform || "مصدر غير محدد", 50));
  const mode = [item.employment, item.workMode]
    .filter((v) => Boolean(v && v !== "غير محدد"))
    .map((v) => escapeTelegramHtml(clip(String(v), 36))).join(" · ");
  const currency = item.budgetCurrency === "SAR" ? "ريال" :
    item.budgetCurrency === "USD" ? "دولار" : "";
  const budget = currency && item.budgetMax > 0
    ? (item.budgetMin > 0 && item.budgetMin !== item.budgetMax
      ? amount(item.budgetMin) + "–" + amount(item.budgetMax)
      : amount(item.budgetMax)) + " " + currency
    : "غير معلن";
  const description = escapeTelegramHtml(clip(item.description, descriptionLength));
  const link = withLink ? publicLink(item.url) : null;

  return [
    "<b>" + String(rank).padStart(2, "0") + " | " + title + "</b>",
    "🏢 " + source + (mode ? "  ·  💼 " + mode : ""),
    "💰 " + budget,
    ...(description ? ["📝 " + description] : []),
    link ? '🔗 <a href="' + escapeTelegramHtml(link) + '">عرض التفاصيل والتقديم</a>' :
      "🔗 رابط التقديم غير متاح",
  ].join("\n");
}

function reportDate(slot: string): { date: string; period: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})-(morning|evening)$/.exec(slot);
  if (!match) return { date: escapeTelegramHtml(clip(slot, 48)), period: "التقرير الدوري" };
  return {
    date: match[3] + "/" + match[2] + "/" + match[1],
    period: match[4] === "morning" ? "التقرير الصباحي" : "التقرير المسائي",
  };
}

function primaryHeader(slot: string, count: number): string {
  const { date, period } = reportDate(slot);
  return [
    "📡 <b>سند | وظائف محاسبة بالسعودية 🇸🇦</b>",
    "📅 " + date + "  ·  " + period,
    "🎯 <b>" + count + " فرصة جديدة</b> في المحاسبة والمالية والزكاة والضرائب",
    "━━━━━━━━━━━━",
  ].join("\n");
}

function continuationHeader(
  part: number, parts: number, start: number, end: number, total: number,
): string {
  return [
    "📡 <b>سند | استكمال الفرص</b>",
    "📨 الجزء " + part + " من " + parts +
      "  ·  الفرص " + start + "–" + end + " من " + total,
    "────────────",
  ].join("\n");
}

const SEPARATOR = "\n\n────────────\n\n";
/** Carried by every channel message, including each part of a split report. */
export const CHANNEL_FOOTER = [
  "",
  "🌐 مقالات وأدوات محاسبية مجانية: https://ahmedelmadni.com/",
  "📣 شارك الفرص مع محاسب بيدوّر على شغل: https://t.me/Radar_4_Jobs",
  "#وظائف_محاسبة #وظائف_السعودية #محاسب #عمل_حر",
].join("\n");
const END_LINE = "\n\n✅ <i>انتهى التقرير · فعّل إشعارات القناة لمتابعة الفرص الجديدة</i>";
const FOOTER = END_LINE + "\n" + CHANNEL_FOOTER;

/**
 * A single daily report may use several Telegram messages. Only the first
 * message carries the date and total; later messages carry short continuations.
 * Every item receives a stable number and is included exactly once.
 * Each serialized HTML message stays under the Telegram 4096-character limit.
 */
export function formatDigestParts(
  items: DigestEntry[], slot: string, maxChars = 3500,
): DigestPart[] {
  if (maxChars < 600 || maxChars > 4096) throw new Error("Telegram message limit is invalid");
  const header = primaryHeader(slot, items.length);
  if (!items.length) {
    return [];
  }

  // Calculate the worst possible header size before packing, including page
  // counters and the last-page footer, so the layout cannot exceed maxChars.
  const n = items.length;
  const maxPageLabel = "\n📨 الجزء " + n + " من " + n +
    "  ·  الفرص " + n + "–" + n + " من " + n;
  const overhead = Math.max(
    (header + maxPageLabel).length,
    continuationHeader(n, n, n, n, n).length,
  );
  const capacity = maxChars - overhead - FOOTER.length - 10;
  if (capacity < 120) throw new Error("Telegram report has insufficient space");

  type Group = { entries: string[]; ids: string[]; first: number; last: number; size: number };
  const groups: Group[] = [];
  let current: Group = { entries: [], ids: [], first: 1, last: 1, size: 0 };

  for (const [index, item] of items.entries()) {
    const rank = index + 1;
    let block = entryLine(item, rank);
    if (block.length > capacity) block = entryLine(item, rank, 65, 45);
    if (block.length > capacity) block = entryLine(item, rank, 42, 0);
    if (block.length > capacity) block = entryLine(item, rank, 42, 0, false);
    if (block.length > capacity) throw new Error("Opportunity cannot fit Telegram limit");

    const separatorLength = current.entries.length ? SEPARATOR.length : 0;
    if (current.entries.length && current.size + separatorLength + block.length > capacity) {
      groups.push(current);
      current = { entries: [], ids: [], first: rank, last: rank, size: 0 };
    }
    current.entries.push(block);
    current.ids.push(item.id);
    current.size += (current.entries.length === 1 ? 0 : SEPARATOR.length) + block.length;
    current.last = rank;
  }
  if (current.entries.length) groups.push(current);

  return groups.map((group, index) => {
    const isFirst = index === 0;
    const isLast = index === groups.length - 1;
    const top = isFirst
      ? header + (groups.length > 1
        ? "\n📨 الجزء 1 من " + groups.length +
          "  ·  الفرص " + group.first + "–" + group.last + " من " + n
        : "")
      : continuationHeader(index + 1, groups.length, group.first, group.last, n);
    const text = top + "\n\n" + group.entries.join(SEPARATOR) +
      (isLast ? FOOTER : "\n" + CHANNEL_FOOTER);
    if (text.length > maxChars) throw new Error("Telegram report exceeded safe character limit");
    return { text, ids: group.ids };
  });
}

/** Typed 403 is the ONLY public-history error eligible for fresh-slot
 * fallback. Unknown parser, freshness or pagination errors stay closed. */
export class ChannelHistoryForbiddenError extends Error {
  readonly observed: ReadonlyMap<string, { messageId: number; opportunities: number }>;
  constructor(observed = new Map<string, { messageId: number; opportunities: number }>()) {
    super("Public channel history HTTP 403; digest recovery withheld");
    this.name = "ChannelHistoryForbiddenError";
    // Positives from already verified pages remain evidence even when a
    // later pagination request is blocked. Never turn them into absence.
    this.observed = new Map(observed);
  }
}

export type SharedChannelCutover = {
  channel_chat_id: string;
  starts_at: string;
  confirmed_at: string;
  all_publishers_share_claim: boolean;
};

function slotDueAt(slot: string) {
  const match = /^(\d{4}-\d{2}-\d{2})-(morning|evening|article)$/.exec(slot);
  if (!match) return NaN;
  return Date.parse(match[1] + (match[2] === "evening" ? "T20:00:00+03:00" : "T08:00:00+03:00"));
}

/** A cutover cannot cover any natural slot due before its future start. */
export function cutoverCoversSlot(slot: string, now: Date, cutover: SharedChannelCutover | null) {
  if (!cutover || cutover.all_publishers_share_claim !== true ||
      !/^-100\d{5,}$/.test(cutover.channel_chat_id)) return false;
  const confirmed = Date.parse(cutover.confirmed_at);
  const starts = Date.parse(cutover.starts_at);
  if (!Number.isFinite(confirmed) || !Number.isFinite(starts) ||
      confirmed >= starts || confirmed > now.getTime() || starts > now.getTime()) return false;
  const { day, hour } = riyadhClock(new Date(starts));
  if ((hour !== 8 && hour !== 20) || starts !== slotDueAt(day + (hour === 20 ? "-evening" : "-morning"))) return false;
  const due = slotDueAt(slot);
  return Number.isFinite(due) && due >= starts;
}

/** HTTP 403 fallback only for a naturally due current Riyadh slot. It
 * cannot bless any earlier report, not-yet-due report or yesterday's replay. */
export function freshCutoverSlot(slot: string, now: Date, cutover: SharedChannelCutover | null) {
  if (!cutoverCoversSlot(slot, now, cutover)) return false;
  const { day, hour } = riyadhClock(now);
  return slot === day + "-article" ? hour >= 8 :
    slot === day + "-morning" ? hour >= 8 && hour < 20 :
    slot === day + "-evening" ? hour >= 20 : false;
}
