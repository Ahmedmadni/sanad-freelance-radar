import { describe, expect, it } from "vitest";
import {
  formatDailyArticle,
  parseArticleUrls,
  parseDailyArticle,
  pickDailyArticleUrl,
} from "./daily-article.logic";

const SITEMAP = `<?xml version="1.0"?><urlset>
  <url><loc>https://ahmedelmadni.com/knowledge/vat</loc></url>
  <url><loc>https://ahmedelmadni.com/knowledge/vat/vat-return-common-mistakes</loc></url>
  <url><loc>https://ahmedelmadni.com/knowledge/ifrs/ifrs-18</loc></url>
  <url><loc>https://ahmedelmadni.com/tools/vat</loc></url>
  <url><loc>https://example.org/knowledge/vat/foreign</loc></url>
</urlset>`;

describe("daily accounting article", () => {
  it("collects only article pages from the site sitemap", () => {
    expect(parseArticleUrls(SITEMAP)).toEqual([
      "https://ahmedelmadni.com/knowledge/ifrs/ifrs-18",
      "https://ahmedelmadni.com/knowledge/vat/vat-return-common-mistakes",
    ]);
  });

  it("starts after the manually posted launch article and rotates daily", () => {
    const urls = parseArticleUrls(SITEMAP);
    expect(pickDailyArticleUrl(urls, "2026-12-15")).toBeNull();
    const first = pickDailyArticleUrl(urls, "2026-12-16");
    const second = pickDailyArticleUrl(urls, "2026-12-17");
    expect(first).not.toBeNull();
    expect(second).not.toBe(first);
    expect(pickDailyArticleUrl(urls, "2026-12-18")).toBe(first);
  });

  it("formats title, summary, article link, site link and hashtags", () => {
    const html = `<title>عنوان &amp; اختبار | المكتبة المحاسبية</title>
      <meta property="og:title" content="أخطاء إقرار ضريبة القيمة المضافة">
      <meta name="description" content="أخطاء شائعة &amp; طريقة تجنبها">`;
    const article = parseDailyArticle(
      "https://ahmedelmadni.com/knowledge/vat/vat-return-common-mistakes", html,
    );
    const message = formatDailyArticle(article);
    expect(message).toContain("📚 <b>مقال اليوم | سند</b>");
    expect(message).toContain("أخطاء إقرار ضريبة القيمة المضافة");
    expect(message).toContain("أخطاء شائعة &amp; طريقة تجنبها");
    expect(message).toContain(
      '<a href="https://ahmedelmadni.com/knowledge/vat/vat-return-common-mistakes">اقرأ المقال</a>',
    );
    expect(message).toContain("https://ahmedelmadni.com/");
    expect(message).toContain("#ضريبة_القيمة_المضافة");
  });
});
