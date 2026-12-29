import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identifyReceipt, parseChannelPage, readChannelReceipts } from "./publisher-evidence-history.server";
import { ChannelHistoryForbiddenError } from "./publisher-evidence-history.server";
import { formatDigestParts } from "./digest.logic";

const now = new Date("2026-12-25T09:18:39Z");
const channel = "Radar_4_Jobs";
function post(id: number, at: string, html: string, name = channel) {
  return '<div class="tgme_widget_message" data-post="' + name + '/' + id + '">' +
    '<div class="tgme_widget_message_text">' + html.replace(/\n/g, "<br>") + '</div>' +
    '<a class="tgme_widget_message_date"><time datetime="' + at + '"></time></a></div>';
}
const items = Array.from({ length: 5 }, (_, i) => ({
  id: "synthetic-" + i, title: "Synthetic job", platform: i === 0 ? "Haraj" : "LinkedIn",
  url: "https://example.test/job/" + i, description: "Test", budgetMin: 0, budgetMax: 0,
}));
const morning = formatDigestParts(items, "2026-12-25-morning")[0]!.text;
function page(html: string) {
  return new Response(html, { status: 200, headers: {
    "content-type": "text/html; charset=utf-8", date: new Date().toUTCString(),
  } });
}

describe("read-only delivery evidence", () => {
  beforeEach(() => vi.stubEnv("TELEGRAM_CHANNEL_ID", "@" + channel));
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("recognizes synthetic reproduction of message 151 by actual slot header", () => {
    const [entry] = parseChannelPage(post(151, "2026-12-25T06:40:00Z", morning), channel);
    expect(identifyReceipt(entry!, "2026-12-25-morning")).toEqual({ messageId: 151, opportunities: 5 });
    expect(identifyReceipt(entry!, "2026-12-25-evening")).toBeNull();
  });
  it("recognizes a historical zero report without treating it as a new delivery", () => {
    const [entry] = parseChannelPage(post(148, "2026-12-24T05:40:00Z", "📡 سند | وظائف محاسبة بالسعودية 🇸🇦\n📅 24/12/2026 · التقرير الصباحي\n🎯 0 فرصة جديدة"), channel);
    expect(identifyReceipt(entry!, "2026-12-24-morning")).toEqual({ messageId: 148, opportunities: 0 });
  });
  it("ignores quoted text and different dates, refuses invalid identities", () => {
    const [entry] = parseChannelPage(post(151, "2026-12-25T06:40:00Z", "Other message\n" + morning), channel);
    expect(identifyReceipt(entry!, "2026-12-25-morning")).toBeNull();
    expect(() => parseChannelPage(post(151, "2026-12-25T06:40:00Z", morning, "Wrong_Channel"), channel)).toThrow();
  });
  it("finds earlier receipt before watchdog, no POST or bot token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(page(post(151, "2026-12-25T06:40:00Z", morning)));
    vi.stubGlobal("fetch", fetchMock);
    expect(await readChannelReceipts(["2026-12-25-morning"], now)).toEqual(new Map([
      ["2026-12-25-morning", { messageId: 151, opportunities: 5 }],
    ]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://t.me/s/Radar_4_Jobs");
    expect(fetchMock.mock.calls[0]![1].method).toBeUndefined();
  });
  it("parses a synthetic rendering of all six slots reported present by Muse on 27 Dec, retaining positive receipts on later 403", async () => {
    // The owner supplied dates, counts and article presence, NOT raw HTML or
    // message IDs. 901–906 are synthetic IDs; none is an asserted live receipt.
    const zero = "📡 سند | وظائف محاسبة بالسعودية 🇸🇦\n📅 26/12/2026 · التقرير الصباحي\n🎯 0 فرصة جديدة";
    const article = "📚 مقال اليوم | سند\nSynthetic article";
    const html = [
      post(901, "2026-12-25T17:52:00Z", formatDigestParts(items.slice(0, 1), "2026-12-25-evening")[0]!.text),
      post(902, "2026-12-26T05:40:00Z", zero),
      post(903, "2026-12-26T06:40:00Z", article),
      post(904, "2026-12-26T20:43:00Z", formatDigestParts(items.slice(0, 4), "2026-12-26-evening")[0]!.text),
      post(905, "2026-12-27T05:40:00Z", article),
      post(906, "2026-12-27T07:25:00Z", formatDigestParts(items.slice(0, 1), "2026-12-27-morning")[0]!.text),
    ].join("");
    const expected = new Map([
      ["2026-12-25-evening", { messageId: 901, opportunities: 1 }],
      ["2026-12-26-morning", { messageId: 902, opportunities: 0 }],
      ["2026-12-26-article", { messageId: 903, opportunities: 0 }],
      ["2026-12-26-evening", { messageId: 904, opportunities: 4 }],
      ["2026-12-27-article", { messageId: 905, opportunities: 0 }],
      ["2026-12-27-morning", { messageId: 906, opportunities: 1 }],
    ]);
    const slots = [...expected.keys()];
    const checkAt = new Date("2026-12-27T09:20:00Z");
    const fetchMock = vi.fn().mockResolvedValueOnce(page(html));
    vi.stubGlobal("fetch", fetchMock);
    expect(await readChannelReceipts(slots, checkAt)).toEqual(expected);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockReset().mockResolvedValueOnce(page(html)).mockResolvedValueOnce(new Response("blocked", { status: 403 }));
    try {
      await readChannelReceipts([...slots, "2026-12-25-morning"], checkAt);
      throw new Error("Expected 403");
    } catch (error) {
      expect(error).toBeInstanceOf(ChannelHistoryForbiddenError);
      expect((error as ChannelHistoryForbiddenError).observed).toEqual(expected);
    }
    expect(fetchMock.mock.calls.every(([, init]) => init.method === undefined)).toBe(true);
  });


  it("audits two identical morning roots with an article between them, while the send guard retains the earliest", async () => {
    const slot = "2026-12-28-morning";
    const report = formatDigestParts(items.slice(0, 2), slot)[0]!.text;
    const html = [
      post(959, "2026-12-27T20:00:00Z", "Older coverage boundary"),
      post(960, "2026-12-27T21:20:00Z", "Previous evening"),
      post(961, "2026-12-28T05:10:00Z", report),
      post(962, "2026-12-28T05:40:00Z", "📚 مقال اليوم | سند\nSynthetic article"),
      post(963, "2026-12-28T06:40:00Z", report),
    ].join("");
    const audit = new Map<string, { messageId: number; opportunities: number }[]>();
    const fetchMock = vi.fn().mockResolvedValueOnce(page(html));
    vi.stubGlobal("fetch", fetchMock);
    const found = await readChannelReceipts([slot, "2026-12-28-article"], new Date("2026-12-28T09:20:00Z"), audit);
    expect(found.get(slot)).toEqual({ messageId: 961, opportunities: 2 });
    expect(audit.get(slot)).toEqual([{ messageId: 961, opportunities: 2 }, { messageId: 963, opportunities: 2 }]);
    expect(audit.get("2026-12-28-article")).toEqual([{ messageId: 962, opportunities: 0 }]);
    expect(fetchMock.mock.calls.every(([, init]) => init.method === undefined)).toBe(true);
  });

  it("requires covered history before concluding there is no receipt", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page(post(151, "2026-12-25T06:40:00Z", "Other")))
      .mockResolvedValueOnce(page(post(147, "2026-12-24T10:00:00Z", "Older")));
    vi.stubGlobal("fetch", fetchMock);
    expect(await readChannelReceipts(["2026-12-25-morning"], now)).toEqual(new Map());
    expect(String(fetchMock.mock.calls[1]![0])).toContain("?before=151");
  });
  it("preserves an observed receipt if the next history page returns 403", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page(post(151, "2026-12-25T06:40:00Z", morning)))
      .mockResolvedValueOnce(new Response("blocked", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await readChannelReceipts(["2026-12-25-morning", "2026-12-24-evening"], now);
      throw new Error("Expected 403");
    } catch (error) {
      expect(error).toBeInstanceOf(ChannelHistoryForbiddenError);
      expect((error as ChannelHistoryForbiddenError).observed.get("2026-12-25-morning")).toEqual({ messageId: 151, opportunities: 5 });
    }
  });
  it("fails closed on blocked pages, stale pages, and incomplete pagination", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("blocked", { status: 403 })));
    await expect(readChannelReceipts(["2026-12-25-morning"], now)).rejects.toThrow("withheld");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(page("<html>not channel history</html>")));
    await expect(readChannelReceipts(["2026-12-25-morning"], now)).rejects.toThrow("withheld");
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => page(post(151, "2026-12-25T06:40:00Z", "Other"))));
    await expect(readChannelReceipts(["2026-12-25-morning"], now)).rejects.toThrow("withheld");
  });
});
