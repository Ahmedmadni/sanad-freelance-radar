import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { safeUrl } from "@/lib/feeds.functions";

const aiSource = readFileSync("src/lib/ai.functions.ts", "utf8");
const feedsSource = readFileSync("src/lib/feeds.functions.ts", "utf8");

describe("sendTelegramTest security", () => {
  it("requires owner authentication and uses server-only Telegram secrets", () => {
    const start = aiSource.indexOf("export const sendTelegramTest");
    const block = aiSource.slice(start);
    expect(block).toContain(".middleware([requireOwner])");
    expect(block).toContain('limitOwnerAction(context.userId, "telegram"');
    expect(block).toContain('process.env["TELEGRAM_BOT_TOKEN"]');
    expect(block).toContain('process.env["TELEGRAM_CHAT_ID"]');
    expect(block).not.toContain("data.token");
    expect(block).not.toContain("data.chatId");
  });
});

describe("fetchSources and safeUrl SSRF protection", () => {
  it("gates fetchSources behind requireOwner and validates redirects and response size", () => {
    const start = feedsSource.indexOf("export const fetchSources");
    const block = feedsSource.slice(start);
    expect(block).toContain(".middleware([requireOwner])");
    expect(block).toContain('limitOwnerAction(context.userId, "fetch-sources"');
    expect(feedsSource).toContain('redirect: "manual"');
    expect(feedsSource).toContain("readResponseLimited(");
  });

  it("allows valid public HTTP(S) feed URLs on standard ports", () => {
    expect(safeUrl("https://www.freelancer.com/rss/job_accounting.xml")).toBe(
      "https://www.freelancer.com/rss/job_accounting.xml",
    );
    expect(safeUrl("http://example.com:80/feed.xml")).toBe("http://example.com/feed.xml");
  });

  it.each([
    "file:///etc/passwd",
    "ftp://example.com/feed.xml",
    "https://user:pass@example.com/feed.xml",
    "https://example.com:8443/feed.xml",
    "http://localhost/admin",
    "http://sub.localhost/admin",
    "http://metadata/computeMetadata/v1/",
    "http://internal-db/query",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://printer.local/status",
    "http://router.home.arpa/",
    "http://127.0.0.1/secret",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/internal",
    "http://172.16.0.1/internal",
    "http://192.168.1.1/admin",
    "http://100.64.0.1/cgnat",
    "http://0.0.0.0/",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
  ])("blocks unsafe URL: %s", (badUrl) => {
    expect(() => safeUrl(badUrl)).toThrow();
  });
});