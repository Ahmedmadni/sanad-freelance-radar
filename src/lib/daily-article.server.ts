import {
  ACCOUNTING_SITEMAP_URL,
  formatDailyArticle,
  parseArticleUrls,
  parseDailyArticle,
  pickDailyArticleUrl,
} from "./daily-article.logic";

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { "User-Agent": "SanadFreelanceRadar/1.0 (+https://t.me/Radar_4_Jobs)" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Daily article source HTTP " + response.status);
  return response.text();
}

/**
 * Build today's article post from ahmedelmadni.com's sitemap, or return null
 * before the rotation start day / when the library is empty. The caller owns
 * the per-day claim that prevents duplicate posts across scheduler retries.
 */
export async function buildDailyArticleMessage(day: string): Promise<string | null> {
  const urls = parseArticleUrls(await fetchText(ACCOUNTING_SITEMAP_URL));
  const url = pickDailyArticleUrl(urls, day);
  if (!url) return null;
  const article = parseDailyArticle(url, await fetchText(url));
  return formatDailyArticle(article);
}
