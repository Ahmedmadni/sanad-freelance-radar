import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const route = readFileSync("src/routes/api/public/radar-delay-check.ts", "utf8");
const runner = readFileSync("src/lib/delay-report.runner.server.ts", "utf8");

describe("automatic radar delay report endpoint security", () => {
  it("exposes a POST-only /api/public/radar-delay-check route protected by managed cron auth", () => {
    expect(route).toContain('createFileRoute("/api/public/radar-delay-check")');
    expect(route).toContain("POST: async");
    expect(route).not.toContain("GET: async");
    expect(route).toContain("authenticateCronRequest(request)");
    expect(route).toContain("if (rejected) return rejected");
    expect(route).toContain("Cache-Control");
    expect(route).not.toContain("TELEGRAM_BOT_TOKEN");
    expect(route).not.toContain("SANAD_DIGEST_CRON_SECRET");
  });

  it("sends delay alerts only via postTelegramChannel and tracks deduplication in radar_delay_alerts", () => {
    expect(runner).toContain("postTelegramChannel(message)");
    expect(runner).toContain('from("radar_delay_alerts")');
    expect(runner).toContain("findOverdueSlots(");
    expect(runner).not.toContain("TELEGRAM_CHAT_ID");
    expect(route).toContain('{ error: "Radar delay check failed; see server logs" }');
    expect(route).not.toContain("error.message.slice(");
  });
});