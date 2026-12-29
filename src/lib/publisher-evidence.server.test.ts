import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPublisherProbe } from "./publisher-evidence.server";

const fixture = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: fixture.from } }));
const now = new Date("2026-12-29T10:00:00Z");
const canonical = "-1001234567890";
const privateId = "12345";

describe("publisher binding evidence on legacy schema (all dependencies mocked)", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://fake-db.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "not-a-real-key");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:fakefixturetoken");
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "@Radar_4_Jobs");
    vi.stubEnv("TELEGRAM_CHAT_ID", privateId);
    fixture.from.mockReset().mockImplementation((table: string) => {
      const result = table === "radar_digest_runs"
        ? { data: [{ slot_key: "2026-12-29-morning", status: "sent", started_at: null, finished_at: null, opportunity_count: 2, message_count: 1, user_id: "never-expose" }], error: null }
        : { data: null, error: { message: "private schema details" } };
      // Mutation, RPC and sender methods are deliberately absent; unexpected
      // calls fail, and no fixture is backed by a real network/database.
      const query = { select: vi.fn(() => query), in: () => query, order: () => query, eq: () => query,
        limit: () => Promise.resolve(result), maybeSingle: () => Promise.resolve(result) };
      return query;
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  function mockedFetch(previewStatus = 200) {
    const mock = vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method && init.method !== "GET") throw new Error("non-GET forbidden");
      if (url.hostname === "api.telegram.org" && url.pathname.endsWith("/getChat")) {
        const channel = url.searchParams.get("chat_id") === "@Radar_4_Jobs";
        return Response.json({ ok: true, result: channel
          ? { id: Number(canonical), type: "channel", username: "Radar_4_Jobs" }
          : { id: Number(privateId), type: "private" } });
      }
      if (url.hostname !== "t.me" || url.pathname !== "/s/Radar_4_Jobs") throw new Error("unexpected network call");
      if (previewStatus !== 200) return new Response("blocked", { status: previewStatus });
      const marker = '<div class="tgme_widget_message" data-post="Radar_4_Jobs/900"><div class="tgme_widget_message_text">Coverage boundary</div><a class="tgme_widget_message_date"><time datetime="2026-12-27T20:00:00Z"></time></a></div>';
      return new Response(marker, { headers: { "content-type": "text/html", date: new Date().toUTCString() } });
    });
    vi.stubGlobal("fetch", mock);
    return mock;
  }

  it("reads legacy checkpoints, canonical GET, public parser without migrated ledger or private disclosures", async () => {
    const fetchMock = mockedFetch();
    const answer = await readPublisherProbe("managed", now);
    expect(answer).toMatchObject({
      publisher_path_label: "managed", label_only_not_authenticated_runner_identity: true, deployment_metadata_required: true,
      history_status: "verified", channel_status: "verified", canonical_channel_id_owner_only: null,
      separate_owner_alert_path: "not-canonical-channel", migrated_ledger: { status: "not-verified", ledger_identity_sha256: null },
      legacy_checkpoint: { status: "read", rows: [{ slot: "2026-12-29-morning", status: "sent", opportunities: 2 }] },
      all_publishers_independently_verified: false, deployment_worker_verified: false, cutoff_approval: false,
    });
    expect(answer.database_binding_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(answer.canonical_channel_identity_sha256).toMatch(/^[a-f0-9]{64}$/);
    const serialized = JSON.stringify(answer);
    for (const privateValue of [canonical, "fake-db.example.test", "fakefixturetoken", "not-a-real-key", "never-expose", "private schema details"]) {
      expect(serialized).not.toContain(privateValue);
    }
    expect(fetchMock.mock.calls.every(([, options]) => options?.method === "GET" || options?.method === undefined)).toBe(true);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("sendMessage"))).toBe(true);
    expect(fixture.from.mock.calls.map(([table]) => table).sort()).toEqual([
      "radar_channel_delivery_cutover", "radar_channel_ledger_identity", "radar_channel_slot_locks", "radar_digest_runs",
    ]);
  });

  it("keeps 403 ambiguous, exposes numeric canonical channel to authorized owner path only", async () => {
    mockedFetch(403);
    const answer = await readPublisherProbe("owner-manual", now);
    expect(answer).toMatchObject({ canonical_channel_id_owner_only: canonical, history_status: "forbidden-403",
      observed: [], all_publishers_independently_verified: false, cutoff_approval: false });
  });

  it("detects an alert target that bypasses the claim by sharing the canonical channel", async () => {
    vi.stubEnv("TELEGRAM_CHAT_ID", "@Radar_4_Jobs");
    mockedFetch();
    expect((await readPublisherProbe("github-watchdog", now)).separate_owner_alert_path).toBe("canonical-channel");
  });

  it("treats missing or wrong public channel as unverified, never substitutes another destination", async () => {
    vi.stubEnv("TELEGRAM_CHANNEL_ID", "@Other_Channel");
    const fetchMock = mockedFetch();
    const answer = await readPublisherProbe("github-primary", now);
    expect(answer).toMatchObject({ channel_status: "unverified", history_status: "unverified",
      canonical_channel_identity_sha256: null, all_publishers_independently_verified: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
