import { escapeTelegramHtml } from "./digest.logic";

export const ACCOUNTING_SITE = "https://ahmedelmadni.com";
export const ACCOUNTING_SITEMAP_URL = ACCOUNTING_SITE + "/sitemap.xml";
/**
 * The launch article was posted to the channel manually on 2026-12-15,
 * so the bot's daily rotation starts the next day to avoid a duplicate.
 */
export const DAILY_ARTICLE_START_DAY = "2026-12-16";

export type DailyArticle = {
  url: string;
  category: string;
  title: string;
  description: string;
};

const CATEGORY_HASHTAGS: Record<string, string> = {
  "financial-accounting": "#محاسبة_مالية",
  "cost-accounting": "#محاسبة_تكاليف",
  "tax-accounting": "#محاسبة_ضريبية",
  "zakat-tax-ksa": "#زكاة_وضريبة",
  vat: "#ضريبة_القيمة_المضافة",
  "financial-statements": "#قوائم_مالية",
  audit: "#مراجعة",
  excel: "#إكسل",
  erp: "#أنظمة_محاسبية",
  entrepreneurship: "#ريادة_أعمال",
  ifrs: "#IFRS",
  "cma-professional": "#CMA",
};

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Article URLs are /knowledge/<category>/<slug>; category indexes are excluded. */
export function parseArticleUrls(sitemapXml: string): string[] {
  const urls = new Set<string>();
  for (const match of sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const raw = decodeEntities(match[1] ?? "");
    try {
      const url = new URL(raw);
      if (url.origin !== ACCOUNTING_SITE) continue;
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 3 && parts[0] === "knowledge") {
        urls.add(ACCOUNTING_SITE + url.pathname);
      }
    } catch {
      // Ignore malformed sitemap entries.
    }
  }
  return [...urls].sort();
}

function dayNumber(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) throw new Error("Invalid article day");
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000);
}

/** One article per Riyadh day, rotating through the whole library before repeating. */
export function pickDailyArticleUrl(urls: string[], day: string): string | null {
  if (!urls.length || day < DAILY_ARTICLE_START_DAY) return null;
  const index = ((dayNumber(day) % urls.length) + urls.length) % urls.length;
  return urls[index] ?? null;
}

function metaContent(html: string, attribute: "name" | "property", key: string): string {
  const pattern = new RegExp(
    "<meta[^>]+\\b" + attribute + '=["\']' + key + '["\'][^>]*\\bcontent=["\']([^"\']*)["\']',
    "i",
  );
  const reversed = new RegExp(
    '<meta[^>]+\\bcontent=["\']([^"\']*)["\'][^>]*\\b' + attribute + '=["\']' + key + '["\']',
    "i",
  );
  return decodeEntities(pattern.exec(html)?.[1] ?? reversed.exec(html)?.[1] ?? "");
}

export function parseDailyArticle(url: string, html: string): DailyArticle {
  const parsed = new URL(url);
  const category = parsed.pathname.split("/").filter(Boolean)[1] ?? "";
  const title = metaContent(html, "property", "og:title") ||
    decodeEntities(/<title>([^<]+)<\/title>/i.exec(html)?.[1] ?? "")
      .replace(/\s*\|\s*المكتبة المحاسبية\s*$/, "");
  const description = metaContent(html, "property", "og:description") ||
    metaContent(html, "name", "description");
  if (!title) throw new Error("Daily article title is unavailable");
  return { url, category, title, description };
}

export function formatDailyArticle(article: DailyArticle): string {
  const chars = Array.from(article.description);
  const description = chars.length > 320 ? chars.slice(0, 319).join("") + "…" : article.description;
  const categoryTag = CATEGORY_HASHTAGS[article.category];
  const hashtags = ["#محاسبة", ...(categoryTag ? [categoryTag] : []), "#وظائف_محاسبة"].join(" ");
  return [
    "📚 <b>مقال اليوم | سند</b>",
    "",
    "<b>" + escapeTelegramHtml(article.title) + "</b>",
    ...(description ? ["", escapeTelegramHtml(description)] : []),
    "",
    '🔗 <a href="' + escapeTelegramHtml(article.url) + '">اقرأ المقال</a>',
    "",
    "🌐 المزيد من المقالات والأدوات المحاسبية: " + ACCOUNTING_SITE + "/",
    "📣 شارك المقال مع محاسب يستفيد منه: https://t.me/Radar_4_Jobs",
    hashtags,
  ].join("\n");
}
