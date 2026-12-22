import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recoverableDigestSlots } from "./digest.logic";
import { runBackgroundRadar } from "./digest.runner.server";

const fixture = vi.hoisted(() => ({
  checkpoints: [] as { slot_key: string; status: string }[],
  enabled: true,
  sourcesOk: true,
  collect: vi.fn(),
  article: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const ok = { data: [], error: null };
  function from(table: string) {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      order: () => query,
      in: () => query,
      update: () => query,
      limit: () => ({
        data: fixture.enabled ? [{ user_id: "test-owner", sends_per_day: 2, sources: [] }] : [],
        error: null,
      }),
      range: () => ok,
      maybeSingle: () => ({ data: null, error: null }),
      insert: () => ok,
      then: (resolve: (result: { data: unknown; error: null }) => unknown) =>
        resolve(table === "radar_digest_runs" ? { data: fixture.checkpoints, error: null } : ok),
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

vi.mock("./feeds.functions", () => ({ collectAllSources: fixture.collect }));
vi.mock("./daily-article.server", () => ({ buildDailyArticleMessage: fixture.article }));
vi.mock("./telegram-channel.server", () => ({ postTelegramChannel: fixture.post }));

const evening = new Date("2026-12-21T18:00:00Z");
const jqAvailable = spawnSync("jq", ["--version"]).status === 0;

function schedulerAccepts(workflow: string, payload: unknown) {
  const yaml = readFileSync(
    new URL("../../.github/workflows/" + workflow, import.meta.url),
    "utf8",
  );
  const filter = yaml.match(/if ! jq -e '([\s\S]*?)' "\$response_file"/)?.[1];
  if (!filter) throw new Error("Missing scheduler response validator in " + workflow);
  const validated = spawnSync("jq", ["-e", filter], { input: JSON.stringify(payload) });
  return validated.status === 0;
}

describe("background radar digest response contract", () => {
  beforeEach(() => {
    vi.stubEnv("SANAD_OWNER_USER_ID", "test-owner");
    vi.stubEnv("SANAD_OWNER_EMAIL", "");
    fixture.checkpoints = [];
    fixture.enabled = true;
    fixture.sourcesOk = true;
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
