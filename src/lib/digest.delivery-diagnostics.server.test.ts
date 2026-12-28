import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelHistoryForbiddenError } from "./digest.logic";
import { githubPublisher, readPublisherEvidence } from "./digest.delivery-diagnostics.server";

const f = vi.hoisted(() => ({ from: vi.fn(), destination: vi.fn(), history: vi.fn(), write: vi.fn(), send: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: f.from } }));
vi.mock("./telegram-channel.server", () => ({ verifyTelegramChannelDestination: f.destination, postTelegramChannel: f.send }));
vi.mock("./digest.history.server", () => ({ readChannelReceipts: f.history }));

const fixtureId = "00000000-0000-4000-8000-000000000001";
const slot = "2026-12-28-morning";
describe("authenticated publisher evidence (disposable fixture)", () => {
  beforeEach(() => {
    f.write.mockReset(); f.send.mockReset();
    f.destination.mockReset().mockResolvedValue({ chatId: "-1001234567890", username: "Radar_4_Jobs" });
    f.from.mockReset().mockImplementation((table: string) => {
      const returns: Record<string, unknown> = {
        radar_channel_ledger_identity: { ledger_id: fixtureId },
        radar_channel_slot_locks: [{ slot_key: slot }],
        radar_digest_runs: [{ slot_key: slot, status: "sent", opportunity_count: 2, message_count: 1,
          publisher_path: "managed", publisher_run_id: null, telegram_message_ids: [963] }],
        radar_channel_delivery_cutover: null,
      };
      const result = { data: returns[table], error: null };
      const query = { select: () => query, eq: () => query,
        single: async () => result, maybeSingle: async () => result, in: async () => result,
        update: f.write, insert: f.write, delete: f.write };
      return query;
    });
    f.history.mockReset().mockImplementation(async (_slots, _now, audit) => {
      audit.set(slot, [{ messageId: 961, opportunities: 2 }, { messageId: 963, opportunities: 2 }]);
      return new Map([[slot, { messageId: 961, opportunities: 2 }]]);
    });
  });
  afterEach(() => vi.restoreAllMocks());
  it("reports duplicate roots and same database identity through each invocation path without claiming universal runtime proof", async () => {
    const now = new Date("2026-12-28T09:20:00Z");
    for (const path of ["github-primary", "github-watchdog", "managed", "owner-manual"] as const) {
      const evidence = await readPublisherEvidence({ path }, now);
      expect(evidence).toMatchObject({ ledger_identity: fixtureId,
        publisher_path: path, duplicate_primary_headers: [{ slot, messages: [{ message_id: 961 }, { message_id: 963 }] }],
        ledger_rows: [{ slot, publisher_path: "managed", telegram_message_ids: [963] }],
        history_status: "verified", cutover: null, all_publishers_independently_verified: false });
      expect(JSON.stringify(evidence)).not.toContain("-1001234567890");
    }
    expect(f.write).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
  });
  it("keeps positive observed headers if later pages are forbidden and restricts caller labels", async () => {
    f.history.mockImplementationOnce(async (_slots, _now, audit) => {
      audit.set(slot, [{ messageId: 961, opportunities: 2 }]); throw new ChannelHistoryForbiddenError();
    });
    const result = await readPublisherEvidence({ path: "managed" }, new Date("2026-12-28T09:20:00Z"));
    expect(result).toMatchObject({ history_status: "forbidden-403", observed: [{ slot, messages: [{ message_id: 961 }] }] });
    expect(githubPublisher(new Request("https://example.test", { headers: {
      "X-Sanad-Publisher": "managed", "X-Sanad-Run-Id": "do not echo",
    } }))).toEqual({ path: "github-other", runId: undefined });
    expect(f.write).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
  });
});
