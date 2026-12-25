import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recoverableDigestSlots } from "./digest.logic";
import { runBackgroundRadar } from "./digest.runner.server";

const fixture = vi.hoisted(() => ({
  checkpoints: [] as { slot_key: string; status: string; user_id?: string; message_count?: number; dispatch_started?: boolean }[],
  enabled: true,
  sourcesOk: true,
  persist: false,
  pending: [] as Array<{ opportunity_id: string; title: string; source: string; url: string; description: string; currency: null; budget_min: number; budget_max: number; employment: null; work_mode: null; first_seen: string }>,
  completed: new Map<string, { status: string; started_at: string | null; message_count?: number; dispatch_started?: boolean; observed_message_id?: number }>(),
  history: vi.fn(),
  collect: vi.fn(),
  article: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const ok = { data: [], error: null };
  function from(table: string) {
    let slot = "";
    let patch: Record<string, unknown> | undefined;
    let ids: string[] = [];
    let slots: string[] = [];
    const query = {
      select: () => query,
      eq: (key: string, value: string) => { if (key === "slot_key") slot = value; return query; },
      is: () => query,
      order: () => query,
      in: (key: string, values: string[]) => { if (key === "opportunity_id") ids = values; if (key === "slot_key") slots = values; return query; },
      update: (value: Record<string, unknown>) => { patch = value; return query; },
      upsert: () => ok,
      limit: () => ({
        data: fixture.enabled ? [{ user_id: "test-owner", sends_per_day: 2, sources: [] }] : [],
        error: null,
      }),
      range: () => fixture.persist ? { data: fixture.pending, error: null } : {
        data: [{ opportunity_id: "mock-job", title: "Synthetic accountant", source: "Haraj",
          url: "https://example.test/job", description: "Test", currency: null, budget_min: 0,
          budget_max: 0, employment: null, work_mode: null, first_seen: "2026-12-21T05:00:00Z" }],
        error: null,
      },
      maybeSingle: () => ({ data: fixture.persist ? fixture.completed.get(slot) ?? null : null, error: null }),
      insert: (row: { slot_key: string; status: string }) => {
        if (fixture.persist) fixture.completed.set(row.slot_key, { status: row.status, started_at: null });
        return ok;
      },
      then: (resolve: (result: { data: unknown; error: null }) => unknown) => {
        if (fixture.persist && patch) {
          if (table === "radar_digest_runs") {
            const current = fixture.completed.get(slot);
            fixture.completed.set(slot, { status: current?.status ?? "sending", started_at: current?.started_at ?? null, ...current, ...patch });
          }
          if (table === "radar_found_opportunities" && patch["notified_at"]) {
            fixture.pending = fixture.pending.filter((row) => !ids.includes(row.opportunity_id));
          }
          return resolve(ok);
        }
        return resolve(table === "radar_digest_runs" ? {
          data: (fixture.persist ? [...Array.from(fixture.completed, ([slot_key, value]) => ({ user_id: "test-owner", slot_key, ...value })), ...fixture.checkpoints] : fixture.checkpoints).filter((row) => (!slot || row.slot_key === slot) && (!slots.length || slots.includes(row.slot_key))),
          error: null,
        } : ok);
      },
    };
    return query;
  }
  return {
    supabaseAdmin: {
      auth: {
        admin: {
          listUsers: async () => ({
            data: { users: [{ id: "test-owner" }] },
            error: null,
          }),
        },
      },
      from,
    },
  };
});

vi.mock("./digest.history.server", () => ({ readChannelReceipts: fixture.history }));
vi.mock("./feeds.functions", () => ({ collectAllSources: fixture.collect }));
vi.mock("./daily-article.server", () => ({ buildDailyArticleMessage: fixture.article }));
vi.mock("./telegram-channel.server", () => ({ postTelegramChannel: fixture.post }));

const evening = new Date("2026-12-21T18:00:00Z");
const jqAvailable = spawnSync("jq", ["--version"]).status === 0;

function schedulerValidation(workflow: string, payload: unknown) {
  const yaml = readFileSync(new URL("../../.github/workflows/" + workflow, import.meta.url), "utf8");
  const filter = yaml.match(/jq -se -f (scripts\/radar-response\.jq) "\$response_file"/)?.[1];
  if (!filter) throw new Error("Missing shared scheduler response validator in " + workflow);
  return spawnSync("jq", ["-se", "-f", filter], { input: JSON.stringify(payload), encoding: "utf8" });
}

function schedulerAccepts(workflow: string, payload: unknown) {
  return schedulerValidation(workflow, payload).status === 0;
}

describe("background radar digest response contract", () => {
  beforeEach(() => {
    vi.stubEnv("SANAD_OWNER_USER_ID", "test-owner");
    vi.stubEnv("SANAD_OWNER_EMAIL", "");
    fixture.checkpoints = [];
    fixture.enabled = true;
    fixture.sourcesOk = true;
    fixture.persist = false;
    fixture.pending = [];
    fixture.completed.clear();
    fixture.history.mockReset().mockResolvedValue(new Map());
    fixture.collect.mockReset().mockImplementation(async () => ({
      items: [],
      statuses: [{ name: "حراج", ok: fixture.sourcesOk }],
    }));
    fixture.article.mockReset().mockResolvedValue("test daily article");
    fixture.post.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("returns only digest statuses, and attaches the single article result to all due slots", async () => {
    const due = recoverableDigestSlots(evening, 2);
    expect(due.length).toBeGreaterThan(1);
    const result = await runBackgroundRadar(evening);
    expect(result.results).toHaveLength(due.length);
    expect(result.results).toEqual(
      due.map((slot) =>
        expect.objectContaining({
          status: "sent",
          slot,
          article_status: "sent",
          article_slot: "2026-12-21-article",
        }),
      ),
    );
    expect(fixture.article).toHaveBeenCalledTimes(1);
    expect(fixture.post.mock.calls.filter(([text]) => text === "test daily article")).toHaveLength(
      1,
    );
  });

  it("preserves already-handled for settled digest slots and does not collect again", async () => {
    fixture.checkpoints = recoverableDigestSlots(evening, 2).map((slot_key) => ({
      slot_key,
      status: "sent",
    }));
    expect((await runBackgroundRadar(evening)).results).toEqual([
      expect.objectContaining({
        status: "already-handled",
        article_status: "sent",
        skipped_collection: true,
      }),
    ]);
    expect(fixture.collect).not.toHaveBeenCalled();
  });

  it("reports an article failure without turning a delivered digest into a failure", async () => {
    fixture.post.mockImplementation(async (text: string) => {
      if (text === "test daily article") throw new Error("fixture article failed");
    });
    const { results } = await runBackgroundRadar(evening);
    expect(results).not.toHaveLength(0);
    for (const row of results) {
      expect(row).toMatchObject({ status: "sent", article_status: "failed" });
    }
  });

  it("does not send an article before its Riyadh morning window", async () => {
    const { results } = await runBackgroundRadar(new Date("2026-12-21T03:00:00Z"));
    expect(results).not.toHaveLength(0);
    for (const row of results) expect(row).toMatchObject({ article_status: "not-due" });
    expect(fixture.article).not.toHaveBeenCalled();
  });

  it("recovers the outstanding morning at the watchdog failure time without an article status row", async () => {
    const watchdogTime = new Date("2026-12-22T09:20:00Z");
    fixture.checkpoints = recoverableDigestSlots(watchdogTime, 2)
      .filter((slot_key) => slot_key.startsWith("2026-12-21"))
      .map((slot_key) => ({ slot_key, status: "sent" }));
    const response = await runBackgroundRadar(watchdogTime);
    expect(response.results).toEqual([
      expect.objectContaining({
        status: "sent",
        slot: "2026-12-22-morning",
        recovery: false,
        article_status: "sent",
        article_slot: "2026-12-22-article",
      }),
    ]);
    expect(fixture.collect).toHaveBeenCalledTimes(1);
    expect(fixture.post).toHaveBeenCalledTimes(2); // One digest, one article.
    if (jqAvailable) {
      expect(schedulerAccepts("radar-watchdog.yml", response)).toBe(true);
    }
  });

  it("does not deliver an article or report success if the required digest fails", async () => {
    fixture.post.mockRejectedValueOnce(new Error("fixture digest failed"));
    await expect(runBackgroundRadar(evening)).rejects.toThrow("fixture digest failed");
    expect(fixture.article).not.toHaveBeenCalled();
  });

  it("keeps all-source outage a hard failure and sends nothing", async () => {
    fixture.sourcesOk = false;
    await expect(runBackgroundRadar(evening)).rejects.toThrow(
      "All opportunity sources are unavailable",
    );
    expect(fixture.post).not.toHaveBeenCalled();
  });

  // Reconstruct the historical producer (ea744459) from an actual mocked
  // 11-opportunity, two-message send at #251's timestamp. The failed run
  // deliberately did not log the raw body, so this is not a captured payload.
  it.skipIf(!jqAvailable)("replays #251 legacy and v2 responses, then proves no second post", async () => {
    const now = new Date("2026-12-23T07:24:04Z");
    fixture.persist = true;
    for (const slot of recoverableDigestSlots(now, 2).filter((slot) => slot.startsWith("2026-12-22"))) {
      fixture.completed.set(slot, { status: "sent", started_at: null });
    }
    const items = Array.from({ length: 11 }, (_, i) => ({
      id: "fixture-" + i, title: "Synthetic senior accountant, financial reporting and reconciliation position " + i, platform: i % 2 ? "LinkedIn" : "Haraj",
      url: "https://example.test/jobs/financial-reporting-accounting-reconciliation-vacancy/" + i, description: "Fictional accounting vacancy with reporting, reconciliation, and monthly close responsibilities in a synthetic company.", budgetMin: 0, budgetMax: 0,
    }));
    fixture.pending = items.map((item) => ({
      opportunity_id: item.id, title: item.title, source: item.platform, url: item.url,
      description: item.description, currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: now.toISOString(),
    }));
    fixture.collect.mockResolvedValue({ items, statuses: [{ name: "Haraj", ok: true }, { name: "LinkedIn", ok: true }] });
    const response = await runBackgroundRadar(now);
    expect(response.contract_version).toBe(2);
    expect(response.results).toEqual([expect.objectContaining({
      status: "sent", discovered: 11, opportunities: 11, telegram_messages: 2,
      sources_ok: 2, slot: "2026-12-23-morning", article_status: "sent",
    })]);
    expect(fixture.post).toHaveBeenCalledTimes(3);
    expect(fixture.pending).toHaveLength(0);
    const legacy = {
      timestamp: response.timestamp, owner_count: response.owner_count,
      results: response.results.map((row) => {
        const { article_status, article_slot, opportunities, telegram_messages, ...digest } = row as Record<string, unknown>;
        void article_status; void article_slot; void opportunities; void telegram_messages;
        return digest;
      }).concat({ status: "daily-article", article_status: "sent", slot: "2026-12-23-article" }),
    };
    const oldFilter = '(.owner_count | type == "number") and (.owner_count > 0) and (.results | type == "array") and (.results | length > 0) and all(.results[]; .status == "sent" or .status == "already-handled" or .status == "in-progress")';
    expect(spawnSync("jq", ["-e", oldFilter], { input: JSON.stringify(legacy) }).status).toBe(1);
    expect(spawnSync("jq", ["-e", oldFilter], { input: JSON.stringify(response) }).status).toBe(0);
    for (const workflow of ["radar-background.yml", "radar-watchdog.yml"]) {
      const normalized = schedulerValidation(workflow, legacy);
      expect(normalized.status).toBe(0);
      expect(JSON.parse(normalized.stdout)).toMatchObject({
        legacy_article_normalized: true, owner_count: 1,
        results: [{ status: "sent", article_status: "sent", article_slot: "2026-12-23-article" }],
      });
      expect(schedulerAccepts(workflow, response)).toBe(true);
      for (const invalid of [
        { ...legacy, owner_count: 0 },
        { ...legacy, results: [legacy.results[1]] },
        { ...legacy, results: [...legacy.results, legacy.results[1]] },
        { ...legacy, results: [{ ...legacy.results[0], status: "failed" }, legacy.results[1]] },
        { ...legacy, results: [{ ...legacy.results[0], sources_ok: 0 }, legacy.results[1]] },
        { ...legacy, results: [legacy.results[0], { ...legacy.results[1], slot: "2026-12-23-morning" }] },
        { ...legacy, results: [legacy.results[0], { ...legacy.results[1], article_status: "unexpected" }] },
        { ...legacy, contract_version: 2 },
        { ...response, results: [{ ...(response.results[0] as object), telegram_messages: 0 }] },
      ]) expect(schedulerAccepts(workflow, invalid)).toBe(false);
    }
    const retry = await runBackgroundRadar(now);
    expect(retry.results).toEqual([expect.objectContaining({
      status: "already-handled", skipped_collection: true, article_status: "already-handled",
    })]);
    expect(fixture.collect).toHaveBeenCalledTimes(1);
    expect(fixture.post).toHaveBeenCalledTimes(3);
    expect(schedulerAccepts("radar-background.yml", retry)).toBe(true);
    expect(schedulerAccepts("radar-watchdog.yml", retry)).toBe(true);
  });

  it("reconciles message 151 at 09:40 Riyadh before watchdog #192, even with no local receipt", async () => {
    const now = new Date("2026-12-25T09:18:39Z");
    fixture.persist = true;
    for (const slot of recoverableDigestSlots(now, 2).filter((s) => s.startsWith("2026-12-24"))) {
      fixture.completed.set(slot, { status: "sent", started_at: null });
    }
    fixture.completed.set("2026-12-25-article", { status: "sent", started_at: null });
    fixture.history.mockImplementation(async (slots: string[]) => new Map(
      slots.includes("2026-12-25-morning") ? [["2026-12-25-morning", { messageId: 151, opportunities: 5 }]] : [],
    ));
    const response = await runBackgroundRadar(now);
    expect(response.results).toEqual([expect.objectContaining({
      status: "already-handled", observed_message_id: 151,
      slot: "2026-12-25-morning", skipped_collection: true,
    })]);
    expect(fixture.completed.get("2026-12-25-morning")).toMatchObject({
      status: "observed", observed_message_id: 151, message_count: 1,
    });
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
    expect((await runBackgroundRadar(now)).results[0]).toMatchObject({ status: "already-handled" });
    expect(fixture.post).not.toHaveBeenCalled();
    if (jqAvailable) expect(schedulerAccepts("radar-watchdog.yml", response)).toBe(true);
  });

  it("honors another owner's sent slot, not only the configured account", async () => {
    const now = new Date("2026-12-25T09:18:39Z");
    fixture.checkpoints = [...recoverableDigestSlots(now, 2), "2026-12-25-article"].map((slot_key) => ({
      user_id: "different-owner", slot_key, status: "sent",
    }));
    const result = await runBackgroundRadar(now);
    expect(result.results[0]).toMatchObject({ status: "already-handled" });
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("withholds recovery when channel evidence is unavailable", async () => {
    fixture.history.mockRejectedValue(new Error("Public channel history could not be verified"));
    await expect(runBackgroundRadar(evening)).rejects.toThrow("could not be verified");
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("does not publish or mark a zero-opportunity digest as sent", async () => {
    fixture.persist = true;
    const result = await runBackgroundRadar(evening);
    expect(result.results).toHaveLength(recoverableDigestSlots(evening, 2).length);
    for (const row of result.results) {
      expect(row).toMatchObject({ status: "no-opportunities", opportunities: 0, telegram_messages: 0, sources_ok: 1 });
    }
    for (const slot of recoverableDigestSlots(evening, 2)) {
      expect(fixture.completed.get(slot)).toMatchObject({ status: "empty", message_count: 0 });
    }
    expect(fixture.post.mock.calls).toEqual([["test daily article"]]);
    if (jqAvailable) {
      expect(schedulerAccepts("radar-watchdog.yml", result)).toBe(true);
      const fakeSent = { ...result, results: [{ ...(result.results[0] as object), status: "sent", telegram_messages: 1 }] };
      expect(schedulerAccepts("radar-watchdog.yml", fakeSent)).toBe(false);
      const noSources = { ...result, results: [{ ...(result.results[0] as object), sources_ok: 0 }] };
      expect(schedulerAccepts("radar-watchdog.yml", noSources)).toBe(false);
    }
  });

  it("checks channel history again after collection to close the observed race", async () => {
    const now = new Date("2026-12-25T09:18:39Z");
    fixture.persist = true;
    for (const slot of recoverableDigestSlots(now, 2).filter((s) => s.startsWith("2026-12-24"))) {
      fixture.completed.set(slot, { status: "sent", started_at: null });
    }
    fixture.completed.set("2026-12-25-article", { status: "sent", started_at: null });
    fixture.history.mockResolvedValueOnce(new Map()).mockResolvedValueOnce(new Map([
      ["2026-12-25-morning", { messageId: 151, opportunities: 5 }],
    ]));
    const result = await runBackgroundRadar(now);
    expect(result.results[0]).toMatchObject({ status: "already-handled", observed_message_id: 151 });
    expect(fixture.collect).toHaveBeenCalledTimes(1);
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("does not replay an uncertain Telegram acknowledgement", async () => {
    const now = new Date("2026-12-25T09:18:39Z");
    fixture.persist = true;
    for (const slot of recoverableDigestSlots(now, 2).filter((s) => s.startsWith("2026-12-24"))) {
      fixture.completed.set(slot, { status: "sent", started_at: null });
    }
    fixture.completed.set("2026-12-25-article", { status: "sent", started_at: null });
    fixture.pending = [{ opportunity_id: "mock-job", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/job", description: "Test", currency: null, budget_min: 0,
      budget_max: 0, employment: null, work_mode: null, first_seen: now.toISOString() }];
    fixture.post.mockRejectedValueOnce(new Error("mock timeout after dispatch"));
    await expect(runBackgroundRadar(now)).rejects.toThrow("mock timeout");
    expect(fixture.completed.get("2026-12-25-morning")).toMatchObject({ status: "failed", dispatch_started: true });
    expect((await runBackgroundRadar(now)).results[0]).toMatchObject({ status: "in-progress" });
    expect(fixture.post).toHaveBeenCalledTimes(1);
  });

  it.skipIf(!jqAvailable).each(["radar-background.yml", "radar-watchdog.yml"])(
    "passes the actual %s jq gate without admitting invalid responses",
    async (workflow: string) => {
      const response = await runBackgroundRadar(evening);
      expect(schedulerAccepts(workflow, response)).toBe(true);
      expect(
        schedulerAccepts(workflow, {
          ...response,
          results: [...response.results, { status: "daily-article" }],
        }),
      ).toBe(false);
      expect(schedulerAccepts(workflow, { ...response, results: [] })).toBe(false);
      fixture.enabled = false;
      expect(schedulerAccepts(workflow, await runBackgroundRadar(evening))).toBe(false);
    },
  );
});
