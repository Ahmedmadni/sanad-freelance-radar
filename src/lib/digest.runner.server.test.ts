import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelHistoryForbiddenError, recoverableDigestSlots, type SharedChannelCutover } from "./digest.logic";
import { runBackgroundRadar } from "./digest.runner.server";

const fixture = vi.hoisted(() => ({
  checkpoints: [] as { slot_key: string; status: string; user_id?: string; message_count?: number; dispatch_started?: boolean }[],
  enabled: true,
  sourcesOk: true,
  persist: false,
  pending: [] as Array<{ opportunity_id: string; title: string; source: string; url: string; description: string; currency: null; budget_min: number; budget_max: number; employment: null; work_mode: null; first_seen: string }>,
  completed: new Map<string, { status: string; started_at: string | null; message_count?: number; dispatch_started?: boolean; observed_message_id?: number }>(),
  cutover: null as SharedChannelCutover | null,
  verifyDestination: vi.fn(),
  prepareSender: vi.fn(),
  nextMessage: 700,
  failReceiptOnce: false,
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
    const filters: Record<string, string> = {};
    let ids: string[] = [];
    let slots: string[] = [];
    const query = {
      select: () => query,
      eq: (key: string, value: string) => { if (key === "slot_key") slot = value; filters[key] = value; return query; },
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
      maybeSingle: () => ({
        data: table === "radar_channel_delivery_cutover" ? fixture.cutover :
          fixture.persist ? fixture.completed.get(slot) ?? null : null, error: null,
      }),
      insert: (row: { slot_key: string; status: string; started_at: string; publisher_path?: string }) => {
        if (fixture.persist) fixture.completed.set(row.slot_key, { ...row });
        return ok;
      },
      then: (resolve: (result: { data: unknown; error: null | { message: string } }) => unknown) => {
        if (patch && table === "radar_digest_runs" && !fixture.persist) return resolve({ data: [{ slot_key: slot }], error: null });
        if (fixture.persist && patch) {
          if (table === "radar_digest_runs") {
            const current = fixture.completed.get(slot);
            if (current && ((filters["status"] && current.status !== filters["status"]) || (filters["started_at"] && current.started_at !== filters["started_at"]))) {
              return resolve(ok);
            }
            if (fixture.failReceiptOnce && patch["telegram_message_ids"]) {
              fixture.failReceiptOnce = false;
              return resolve({ data: [], error: { message: "fixture durable receipt write failed" } });
            }
            fixture.completed.set(slot, { status: current?.status ?? "sending", started_at: current?.started_at ?? null, ...current, ...patch });
            return resolve({ data: [{ slot_key: slot }], error: null });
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
vi.mock("./telegram-channel.server", () => ({
  prepareTelegramChannelSender: fixture.prepareSender,
  verifyTelegramChannelDestination: fixture.verifyDestination,
}));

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
    fixture.cutover = null;
    fixture.nextMessage = 700;
    fixture.failReceiptOnce = false;
    fixture.verifyDestination.mockReset().mockResolvedValue({ chatId: "-1001234567890", username: "Radar_4_Jobs" });
    fixture.prepareSender.mockReset().mockImplementation(async () => ({ post: fixture.post }));
    fixture.history.mockReset().mockResolvedValue(new Map());
    fixture.collect.mockReset().mockImplementation(async () => ({
      items: [],
      statuses: [{ name: "حراج", ok: fixture.sourcesOk }],
    }));
    fixture.article.mockReset().mockResolvedValue("test daily article");
    fixture.post.mockReset().mockImplementation(async () => ({
      chatId: "-1001234567890", messageId: fixture.nextMessage++, date: 1798257600,
    }));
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
      return { chatId: "-1001234567890", messageId: fixture.nextMessage++, date: 1798257600 };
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

  it("keeps a read-only destination-check failure before dispatch rather than marking a send uncertain", async () => {
    fixture.persist = true;
    fixture.prepareSender.mockRejectedValueOnce(new Error("getChat preflight failed"));
    const slot = recoverableDigestSlots(evening, 2)[0]!;
    fixture.pending = [{ opportunity_id: "prep-job", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/job", description: "Test", currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: evening.toISOString() }];
    await expect(runBackgroundRadar(evening)).rejects.toThrow("getChat preflight failed");
    expect(fixture.completed.get(slot)).toMatchObject({ status: "failed", message_count: 0 });
    expect(fixture.completed.get(slot)?.dispatch_started).not.toBe(true);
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


  it("reproduces 28 Dec 08:10/08:40/09:40: accepted digest with lost receipt never sends again, including during article", async () => {
    const first = new Date("2026-12-28T05:10:00Z");
    fixture.persist = true;
    for (const slot of recoverableDigestSlots(first, 2).filter((s) => s.startsWith("2026-12-27"))) {
      fixture.completed.set(slot, { status: "sent", started_at: null, message_count: 1 });
    }
    fixture.pending = ["first", "second"].map(id => ({
      opportunity_id: id, title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/" + id, description: "Test", currency: null,
      budget_min: 0, budget_max: 0, employment: null, work_mode: null, first_seen: first.toISOString(),
    }));
    fixture.failReceiptOnce = true;
    await expect(runBackgroundRadar(first, { path: "managed" })).rejects.toThrow("durable receipt write failed");
    expect(fixture.completed.get("2026-12-28-morning")).toMatchObject({
      status: "failed", dispatch_started: true, publisher_path: "managed",
    });
    expect(fixture.pending).toHaveLength(2); // No premature notified_at.
    expect(fixture.post).toHaveBeenCalledTimes(1);
    const article = await runBackgroundRadar(new Date("2026-12-28T05:40:00Z"), { path: "managed" });
    expect(article.results[0]).toMatchObject({ status: "in-progress", article_status: "sent" });
    const retry = await runBackgroundRadar(new Date("2026-12-28T06:40:00Z"), { path: "github-watchdog", runId: "999" });
    expect(retry.results[0]).toMatchObject({ status: "in-progress", article_status: "already-handled" });
    expect(fixture.post).toHaveBeenCalledTimes(2); // Exactly one digest + one article.
    expect(fixture.collect).toHaveBeenCalledTimes(1);
    expect(fixture.pending).toHaveLength(2);
  });


  it("30 Dec 08:40/09:10/09:40/11:03: blocks a partially repeated morning and an empty follow-up after a lost receipt", async () => {
    // Synthetic mocked reproduction of the reported 3 -> 5 (same 3 + 2) -> 0
    // count sequence. No actual Telegram IDs, HTTP requests, or production data.
    const first = new Date("2026-12-30T05:40:00Z");
    const slot = "2026-12-30-morning";
    fixture.persist = true;
    for (const prior of recoverableDigestSlots(first, 2).filter((s) => s.startsWith("2026-12-29"))) {
      fixture.completed.set(prior, { status: "sent", started_at: null, message_count: 1 });
    }
    const opportunity = (id: string) => ({
      opportunity_id: id, title: "Synthetic accountant " + id, source: "Haraj",
      url: "https://example.test/" + id, description: "Test", currency: null,
      budget_min: 0, budget_max: 0, employment: null, work_mode: null, first_seen: first.toISOString(),
    });
    const initial = ["a", "b", "c"].map(opportunity);
    fixture.pending = [...initial];
    fixture.failReceiptOnce = true;
    await expect(runBackgroundRadar(first, { path: "managed" })).rejects.toThrow("durable receipt write failed");
    expect(fixture.completed.get(slot)).toMatchObject({ status: "failed", dispatch_started: true, publisher_path: "managed" });
    expect(fixture.pending).toHaveLength(3);
    expect(fixture.post).toHaveBeenCalledTimes(1);

    const article = await runBackgroundRadar(new Date("2026-12-30T06:10:00Z"), { path: "managed" });
    expect(article.results[0]).toMatchObject({ status: "in-progress", article_status: "sent" });

    // Emulate two additional pending records made available before the next
    // publisher. The three unacknowledged records remain pending.
    fixture.pending = [...initial, opportunity("d"), opportunity("e")];
    const second = await runBackgroundRadar(new Date("2026-12-30T06:40:00Z"), { path: "managed" });
    expect(second.results[0]).toMatchObject({ status: "in-progress", article_status: "already-handled" });
    expect(fixture.pending).toHaveLength(5);
    expect(fixture.post).toHaveBeenCalledTimes(2); // one digest and one article

    // A zero eligible queue cannot make the ambiguous morning slot replayable.
    fixture.pending = [];
    const later = await runBackgroundRadar(new Date("2026-12-30T08:03:00Z"), { path: "github-primary", runId: "synthetic" });
    expect(later.results[0]).toMatchObject({ status: "in-progress", article_status: "already-handled" });
    expect(fixture.collect).toHaveBeenCalledTimes(1);
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.completed.get(slot)).toMatchObject({ status: "failed", dispatch_started: true, publisher_path: "managed" });
  });

  it("30 Dec counted sending checkpoint after timeout cannot become a zero-opportunity sent row after lease expiry", async () => {
    const now = new Date("2026-12-30T08:03:00Z");
    const slot = "2026-12-30-morning";
    fixture.persist = true;
    for (const prior of recoverableDigestSlots(now, 2).filter((s) => s.startsWith("2026-12-29"))) {
      fixture.completed.set(prior, { status: "sent", started_at: null, message_count: 1 });
    }
    fixture.completed.set("2026-12-30-article", { status: "sent", started_at: null, message_count: 1 });
    const counted = { status: "sending", started_at: "2026-12-30T06:40:06.400Z", message_count: 1, opportunity_count: 5 };
    fixture.completed.set(slot, counted);
    const outcome = await runBackgroundRadar(now, { path: "github-primary", runId: "synthetic" });
    expect(outcome.results[0]).toMatchObject({ status: "in-progress", article_status: "already-handled", skipped_collection: true });
    expect(fixture.completed.get(slot)).toEqual(counted);
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("a reclaimed same-owner lease cannot dispatch or mark the replacement failed", async () => {
    const first = new Date("2026-12-28T05:10:00Z");
    fixture.persist = true;
    for (const slot of recoverableDigestSlots(first, 2).filter((s) => s.startsWith("2026-12-27"))) {
      fixture.completed.set(slot, { status: "sent", started_at: null });
    }
    fixture.pending = [{ opportunity_id: "lease", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/lease", description: "Test", currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: first.toISOString() }];
    const replacement = "2026-12-28T06:40:00.000Z";
    fixture.prepareSender.mockImplementationOnce(async () => {
      fixture.completed.set("2026-12-28-morning", { status: "sending", started_at: replacement });
      return { post: fixture.post };
    });
    await expect(runBackgroundRadar(first)).rejects.toThrow("lease lost");
    expect(fixture.post).not.toHaveBeenCalled();
    expect(fixture.completed.get("2026-12-28-morning")).toMatchObject({ status: "sending", started_at: replacement });
  });

  it("flags the historical 25 evening and 26 morning terminal rows as unverified without replaying them", async () => {
    const checkTime = new Date("2026-12-26T09:20:00Z");
    fixture.checkpoints = [...recoverableDigestSlots(checkTime, 2), "2026-12-26-article"].map(slot_key => ({ slot_key, status: "sent", message_count: 1 }));
    const response = await runBackgroundRadar(checkTime);
    expect(response.unverified_prior_slots).toContain("2026-12-25-evening");
    expect(response.unverified_prior_slots).toContain("2026-12-26-morning");
    expect(response.unverified_prior_slots).toContain("2026-12-26-article");
    expect(response.results[0]).toMatchObject({ status: "already-handled", skipped_collection: true });
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  function approvedCutover() {
    fixture.cutover = {
      channel_chat_id: "-1001234567890", starts_at: "2026-12-27T05:00:00Z",
      confirmed_at: "2026-12-26T09:00:00Z", all_publishers_share_claim: true,
    };
  }
  const freshTime = new Date("2026-12-27T06:40:00Z");

  it("uses the approved fresh shared claim on HTTP 403, not older missing slots, and never replays its receipt", async () => {
    fixture.persist = true;
    approvedCutover();
    fixture.completed.set("2026-12-26-morning", { status: "sent", started_at: null, message_count: 1 });
    fixture.pending = [{ opportunity_id: "fresh-job", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/job", description: "Test", currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: freshTime.toISOString() }];
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    const response = await runBackgroundRadar(freshTime);
    expect(response.history_withheld_slots).toEqual(["2026-12-26-evening"]);
    expect(response.unverified_prior_slots).toEqual(["2026-12-26-morning"]);
    expect(response.results).toEqual([expect.objectContaining({
      status: "sent", slot: "2026-12-27-morning", telegram_message_ids: [700], history_mode: "shared-cutover",
      article_status: "sent", article_message_id: 701, article_history_mode: "shared-cutover",
    })]);
    expect(fixture.completed.get("2026-12-27-morning")).toMatchObject({
      status: "sent", telegram_chat_id: "-1001234567890", telegram_message_ids: [700],
      message_count: 1, dispatch_started: false,
    });
    expect(fixture.completed.has("2026-12-26-evening")).toBe(false);
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.prepareSender.mock.calls.every(([chatId]) => chatId === "-1001234567890")).toBe(true);
    const retry = await runBackgroundRadar(freshTime);
    expect(retry.history_withheld_slots).toEqual(["2026-12-26-evening"]);
    expect(retry.results).toEqual([expect.objectContaining({ status: "in-progress", article_status: "already-handled", skipped_collection: true })]);
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.collect).toHaveBeenCalledTimes(1);
    if (jqAvailable) {
      expect(schedulerAccepts("radar-watchdog.yml", response)).toBe(true);
      expect(schedulerAccepts("radar-background.yml", { ...response, results: [{ ...(response.results[0] as object), telegram_message_ids: [] }] })).toBe(false);
      expect(schedulerAccepts("radar-watchdog.yml", { ...response, results: [{ ...(response.results[0] as object), article_message_id: null }] })).toBe(false);
      expect(schedulerAccepts("radar-watchdog.yml", retry)).toBe(true);
    }
  });

  it("27 Dec confirmed deliveries stay terminal; a hypothetical approved 28 Dec 08:00 Riyadh cutover permits only fresh due slots on 403", async () => {
    fixture.persist = true;
    // Test-only ledger; no production calls and no actual cutover approval.
    for (const slot of ["2026-12-25-evening", "2026-12-26-morning", "2026-12-26-article", "2026-12-26-evening", "2026-12-27-article", "2026-12-27-morning"]) {
      fixture.completed.set(slot, { status: "sent", started_at: null, message_count: 1 });
    }
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    fixture.cutover = {
      channel_chat_id: "-1001234567890", starts_at: "2026-12-28T05:00:00Z",
      confirmed_at: "2026-12-27T10:00:00Z", all_publishers_share_claim: true,
    };
    await expect(runBackgroundRadar(new Date("2026-12-27T17:10:00Z"))).rejects.toThrow("403");
    expect(fixture.post).not.toHaveBeenCalled();
    expect(fixture.collect).not.toHaveBeenCalled();
    const due = new Date("2026-12-28T05:10:00Z");
    fixture.pending = [{ opportunity_id: "future-slot-job", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/job", description: "Test", currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: due.toISOString() }];
    const first = await runBackgroundRadar(due);
    expect(first.history_withheld_slots).toContain("2026-12-27-evening");
    expect(first.results).toEqual([expect.objectContaining({
      status: "sent", slot: "2026-12-28-morning", history_mode: "shared-cutover",
      telegram_message_ids: [700], article_status: "sent", article_message_id: 701,
    })]);
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.completed.has("2026-12-27-evening")).toBe(false);
    expect(fixture.completed.get("2026-12-27-morning")).toMatchObject({ status: "sent", message_count: 1 });
    await runBackgroundRadar(due);
    expect(fixture.post).toHaveBeenCalledTimes(2);
    expect(fixture.collect).toHaveBeenCalledTimes(1);
  });


  it("conditional 29 Dec 20:00 Riyadh cutover is never backdated to 28 Dec and never permits the earlier 29 Dec morning", async () => {
    fixture.persist = true;
    fixture.cutover = {
      channel_chat_id: "-1001234567890", starts_at: "2026-12-29T17:00:00Z",
      confirmed_at: "2026-12-29T15:00:00Z", all_publishers_share_claim: true,
    };
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    await expect(runBackgroundRadar(new Date("2026-12-29T16:59:59Z"))).rejects.toThrow("403");
    expect(fixture.post).not.toHaveBeenCalled();
    const evening = new Date("2026-12-29T17:10:00Z");
    fixture.pending = [{ opportunity_id: "later-evening", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/later-evening", description: "Test", currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: evening.toISOString() }];
    const first = await runBackgroundRadar(evening, { path: "managed" });
    expect(first.history_withheld_slots).toContain("2026-12-29-morning");
    expect(first.results).toEqual([expect.objectContaining({ status: "sent", slot: "2026-12-29-evening", history_mode: "shared-cutover" })]);
    await runBackgroundRadar(new Date("2026-12-29T18:40:00Z"), { path: "github-watchdog", runId: "999" });
    expect(fixture.post).toHaveBeenCalledTimes(1);
  });

  it("does not repost a current-slot receipt preserved from a page before later 403", async () => {
    approvedCutover();
    fixture.persist = true;
    fixture.completed.set("2026-12-27-article", { status: "sent", started_at: null });
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError(new Map([
      ["2026-12-27-morning", { messageId: 151, opportunities: 5 }],
    ])));
    const result = await runBackgroundRadar(freshTime);
    expect(result.results).toEqual([expect.objectContaining({
      status: "already-handled", slot: "2026-12-27-morning", observed_message_id: 151,
    })]);
    expect(fixture.completed.get("2026-12-27-morning")).toMatchObject({ status: "observed", observed_message_id: 151 });
    expect(fixture.post).not.toHaveBeenCalled();
    expect(fixture.collect).not.toHaveBeenCalled();
  });

  it("can start at the next evening on the same day without replaying that morning or article", async () => {
    fixture.persist = true;
    fixture.cutover = {
      channel_chat_id: "-1001234567890", starts_at: "2026-12-26T17:00:00Z",
      confirmed_at: "2026-12-26T09:00:00Z", all_publishers_share_claim: true,
    };
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    const eveningTime = new Date("2026-12-26T17:02:00Z");
    fixture.pending = [{ opportunity_id: "fresh-evening", title: "Synthetic accountant", source: "Haraj",
      url: "https://example.test/job", description: "Test", currency: null, budget_min: 0, budget_max: 0,
      employment: null, work_mode: null, first_seen: eveningTime.toISOString() }];
    const outcome = await runBackgroundRadar(eveningTime);
    expect(outcome.results).toEqual([expect.objectContaining({
      status: "sent", slot: "2026-12-26-evening", history_mode: "shared-cutover", article_status: "failed",
    })]);
    expect(outcome.history_withheld_slots).toContain("2026-12-26-morning");
    expect(fixture.post).toHaveBeenCalledTimes(1);
  });

  it("does not bypass a 403 for an unapproved, past, future or mismatched cutover", async () => {
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    await expect(runBackgroundRadar(freshTime)).rejects.toThrow("403");
    approvedCutover();
    await expect(runBackgroundRadar(new Date("2026-12-26T06:40:00Z"))).rejects.toThrow("403");
    fixture.verifyDestination.mockResolvedValue({ chatId: "-1009999999999", username: "Radar_4_Jobs" });
    await expect(runBackgroundRadar(freshTime)).rejects.toThrow("destination mismatch");
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("does not turn malformed or stale history into a fresh-slot permission", async () => {
    approvedCutover();
    fixture.history.mockRejectedValue(new Error("Public channel history could not be verified"));
    await expect(runBackgroundRadar(freshTime)).rejects.toThrow("could not be verified");
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("honors an ambiguous or cross-owner fresh claim on 403 without reposting", async () => {
    approvedCutover();
    fixture.persist = true;
    fixture.checkpoints = [
      { slot_key: "2026-12-26-morning", status: "sent", user_id: "other-owner" },
      { slot_key: "2026-12-27-morning", status: "failed", dispatch_started: true, user_id: "other-owner" },
      { slot_key: "2026-12-27-article", status: "sent", user_id: "other-owner" },
    ];
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    const result = await runBackgroundRadar(freshTime);
    expect(result.results[0]).toMatchObject({ status: "in-progress", skipped_collection: true, article_status: "already-handled" });
    expect(fixture.collect).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
  });

  it("records no-opportunities on a fresh 403 cutover slot, with zero Telegram messages", async () => {
    approvedCutover();
    fixture.persist = true;
    fixture.completed.set("2026-12-27-article", { status: "sent", started_at: null });
    fixture.history.mockRejectedValue(new ChannelHistoryForbiddenError());
    const result = await runBackgroundRadar(freshTime);
    expect(result.results).toEqual([expect.objectContaining({
      status: "no-opportunities", slot: "2026-12-27-morning", opportunities: 0, telegram_messages: 0,
    })]);
    expect(fixture.completed.get("2026-12-27-morning")).toMatchObject({ status: "empty", message_count: 0 });
    expect(fixture.post).not.toHaveBeenCalled();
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
