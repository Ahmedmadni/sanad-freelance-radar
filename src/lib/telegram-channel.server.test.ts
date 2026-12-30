import { afterEach, describe, expect, it, vi } from "vitest";
import { postTelegramChannel, telegramChannelId } from "./telegram-channel.server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("public Telegram channel destination", () => {
  it("accepts public usernames and Telegram channel numeric IDs", () => {
    expect(telegramChannelId("@SanadJobs2026")).toBe("@SanadJobs2026");
    expect(telegramChannelId(" -1001234567890 ")).toBe("-1001234567890");
  });

  it("does not allow private chat IDs, URLs, or arbitrary channel names", () => {
    for (const candidate of ["123456789", "-123456789", "https://t.me/channel", "", "@bot"]) {
      expect(() => telegramChannelId(candidate)).toThrow();
    }
  });

  it("never falls back to TELEGRAM_CHAT_ID when the channel is unset", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456789:FAKE_TEST_TOKEN_FOR_UNIT_TESTS");
    vi.stubEnv("TELEGRAM_CHAT_ID", "123456789");
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(postTelegramChannel("Test")).rejects.toThrow("TELEGRAM_CHANNEL_ID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends public messages only to the configured channel", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456789:FAKE_TEST_TOKEN_FOR_UNIT_TESTS");
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "@Radar_4_Jobs");
    vi.stubEnv("TELEGRAM_CHAT_ID", "123456789");
    const chat = { id: -1001234567890, type: "channel", username: "Radar_4_Jobs" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, result: chat }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, result: { chat, message_id: 701, date: 1798257600 } }) });
    vi.stubGlobal("fetch", fetchMock);
    await postTelegramChannel("✅ اختبار");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/getChat$/);
    const init = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toMatchObject({
      chat_id: "-1001234567890",
      text: "✅ اختبار",
      parse_mode: "HTML",
    });
  });

  it("reports missing channel post permission without exposing the token", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456789:FAKE_TEST_TOKEN_FOR_UNIT_TESTS");
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "@Radar_4_Jobs");
    const chat = { id: -1001234567890, type: "channel", username: "Radar_4_Jobs" };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, result: chat }) })
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ ok: false }) }));
    await expect(postTelegramChannel("Test")).rejects.toThrow("مشرف");
  });
});

describe("delivery acknowledgement proof", () => {
  const chat = { id: -1001234567890, type: "channel", username: "Radar_4_Jobs" };
  function mockApi(sendResult: unknown) {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456789:FAKE_TEST_TOKEN_FOR_UNIT_TESTS");
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "@Radar_4_Jobs");
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true, status: 200,
      json: async () => url.endsWith("/getChat") ? { ok: true, result: chat } : sendResult,
    }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  it("rejects an OK response missing the actual message receipt", async () => {
    const fetchMock = mockApi({ ok: true });
    await expect(postTelegramChannel("Test")).rejects.toThrow();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/sendMessage"))).toHaveLength(1);
  });
  it("rejects an OK receipt belonging to a different channel", async () => {
    mockApi({ ok: true, result: { message_id: 701, date: 1798257600, chat: { ...chat, id: -1002222222222, username: "Wrong_Channel" } } });
    await expect(postTelegramChannel("Test")).rejects.toThrow();
  });
  it("rejects a wrong configured public channel before even sending", async () => {
    const fetchMock = mockApi({ ok: true, result: { message_id: 701, date: 1798257600, chat } });
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "@Wrong_Channel");
    await expect(postTelegramChannel("Test")).rejects.toThrow();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/sendMessage"))).toHaveLength(0);
  });
  it("returns a verifiable message ID for the expected destination", async () => {
    mockApi({ ok: true, result: { message_id: 701, date: 1798257600, chat } });
    expect(await postTelegramChannel("Test")).toMatchObject({ chatId: String(chat.id), messageId: 701 });
  });
});
