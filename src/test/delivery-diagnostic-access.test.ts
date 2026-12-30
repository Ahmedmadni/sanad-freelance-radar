import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelHistoryForbiddenError } from "@/lib/digest.logic";
import { Route } from "@/routes/api/radar-cron";

const fixture = vi.hoisted(() => ({
  from: vi.fn(),
  verify: vi.fn(),
  history: vi.fn(),
  eligible: vi.fn(),
  run: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: fixture.from } }));
vi.mock("@/integrations/supabase/cron-auth", () => ({
  authenticateCronRequest: vi.fn(async () => new Response("Unauthorized", { status: 401 })),
}));
vi.mock("@/lib/telegram-channel.server", () => ({
  verifyTelegramChannelDestination: fixture.verify, postTelegramChannel: fixture.post,
}));
vi.mock("@/lib/digest.history.server", () => ({ readChannelReceipts: fixture.history }));
vi.mock("@/lib/digest.runner.server", () => ({
  verifiedFreshCutoverSlots: fixture.eligible, runBackgroundRadar: fixture.run,
}));

const handler = (Route as unknown as {
  server: { handlers: { GET: (args: { request: Request }) => Promise<Response> } };
}).server.handlers.GET;
function request(path: string, auth = true) {
  return new Request("https://example.test/api/radar-cron" + path,
    { headers: auth ? { Authorization: "Bearer mock-cron-secret" } : {} });
}

describe("authenticated deployed delivery evidence probe", () => {
  beforeEach(() => {
    vi.stubEnv("SANAD_DIGEST_CRON_SECRET", "mock-cron-secret");
    fixture.from.mockReset().mockReturnValue({ select: () => ({ limit: async () => ({ error: null }) }) });
    fixture.verify.mockReset().mockResolvedValue({ chatId: "-1001234567890", username: "Radar_4_Jobs" });
    fixture.history.mockReset().mockResolvedValue(new Map([["2026-12-25-morning", { messageId: 151, opportunities: 5 }]]));
    fixture.eligible.mockReset().mockResolvedValue(new Map());
    fixture.run.mockReset();
    fixture.post.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requires cron authorization before any read, source, claim or dispatch", async () => {
    const response = await handler({ request: request("?history_check=1", false) });
    expect(response.status).toBe(401);
    expect(fixture.from).not.toHaveBeenCalled();
    expect(fixture.verify).not.toHaveBeenCalled();
    expect(fixture.history).not.toHaveBeenCalled();
    expect(fixture.run).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("reports schema and canonical channel readiness without a publication", async () => {
    const response = await handler({ request: request("") });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ delivery_guard: "channel-slot-v1", receipt_guard: "telegram-ack-v1", expected_channel: "Radar_4_Jobs" });
    expect(fixture.from).toHaveBeenCalledWith("radar_channel_delivery_cutover");
    expect(fixture.history).not.toHaveBeenCalled();
    expect(fixture.run).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("reports actual parser evidence or 403 plus eligible fresh slots without dispatching", async () => {
    const verified = await handler({ request: request("?history_check=1") });
    expect(await verified.json()).toMatchObject({ history_status: "verified", observed: [{ slot: "2026-12-25-morning", message_id: 151, opportunities: 5 }] });
    fixture.history.mockRejectedValueOnce(new ChannelHistoryForbiddenError());
    fixture.eligible.mockResolvedValueOnce(new Map([["2026-12-26-evening", "-1001234567890"]]));
    const blocked = await handler({ request: request("?history_check=1") });
    const body = await blocked.json();
    expect(body).toMatchObject({ history_status: "forbidden-403", fresh_cutover_slots: ["2026-12-26-evening"] });
    expect(JSON.stringify(body)).not.toContain("-1001234567890");
    expect(fixture.run).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });
});
