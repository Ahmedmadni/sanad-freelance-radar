import { describe, expect, it } from "vitest";
import {
  DELAY_THRESHOLD_MS,
  delayAlertGate,
  findOverdueSlots,
  formatDelayDuration,
  formatDelayReportMessage,
  slotScheduledAt,
  type AlertCheckpoint,
  type RunCheckpoint,
} from "./delay-report.logic";
import { recoverableDigestSlots } from "./digest.logic";

describe("radar delay detection rules", () => {
  it("maps Riyadh morning and evening slots to exact UTC scheduled times", () => {
    expect(slotScheduledAt("2026-12-03-morning")?.toISOString()).toBe("2026-12-03T05:00:00.000Z");
    expect(slotScheduledAt("2026-12-03-evening")?.toISOString()).toBe("2026-12-03T17:00:00.000Z");
    expect(slotScheduledAt("2026-02-31-morning")).toBeNull();
    expect(slotScheduledAt("invalid-slot")).toBeNull();
  });

  it("does not trigger before the 2-hour threshold and triggers at 2+ hours", () => {
    const candidates = ["2026-12-03-morning"];
    const emptyRuns = new Map<string, RunCheckpoint>();
    const emptyAlerts = new Map<string, AlertCheckpoint>();

    // 09:59 Riyadh (06:59 UTC) = 1h 59m late -> no alert yet
    expect(findOverdueSlots(candidates, emptyRuns, emptyAlerts, new Date("2026-12-03T06:59:00Z")))
      .toEqual([]);

    // 10:00 Riyadh (07:00 UTC) = exactly 2h 00m late -> alert triggers
    const exact = findOverdueSlots(candidates, emptyRuns, emptyAlerts, new Date("2026-12-03T07:00:00Z"));
    expect(exact).toEqual([
      {
        slot: "2026-12-03-morning",
        scheduledAt: "2026-12-03T05:00:00.000Z",
        delayMinutes: 120,
        runStatus: "not_started",
      },
    ]);
    expect(DELAY_THRESHOLD_MS).toBe(2 * 60 * 60 * 1000);
  });

  it("skips sent or actively-sending runs and detects failed or stalled runs", () => {
    const now = new Date("2026-12-03T11:30:00Z"); // 14:30 Riyadh (6h 30m after morning)
    const emptyAlerts = new Map<string, AlertCheckpoint>();

    const sentRuns = new Map<string, RunCheckpoint>([
      ["2026-12-03-morning", { status: "sent", started_at: "2026-12-03T05:05:00Z" }],
    ]);
    expect(findOverdueSlots(["2026-12-03-morning"], sentRuns, emptyAlerts, now)).toEqual([]);

    const activeRuns = new Map<string, RunCheckpoint>([
      ["2026-12-03-morning", { status: "sending", started_at: "2026-12-03T11:20:00Z" }],
    ]);
    expect(findOverdueSlots(["2026-12-03-morning"], activeRuns, emptyAlerts, now)).toEqual([]);

    const failedRuns = new Map<string, RunCheckpoint>([
      ["2026-12-03-morning", { status: "failed", started_at: "2026-12-03T06:00:00Z" }],
    ]);
    expect(findOverdueSlots(["2026-12-03-morning"], failedRuns, emptyAlerts, now)[0]?.runStatus)
      .toBe("failed");

    const stalledRuns = new Map<string, RunCheckpoint>([
      ["2026-12-03-morning", { status: "sending", started_at: "2026-12-03T08:00:00Z" }],
    ]);
    expect(findOverdueSlots(["2026-12-03-morning"], stalledRuns, emptyAlerts, now)[0]?.runStatus)
      .toBe("stalled");
  });

  it("sends at most one delay alert per slot and allows retrying failed alerts", () => {
    const now = new Date("2026-12-03T10:15:00Z");
    const emptyRuns = new Map<string, RunCheckpoint>();

    expect(delayAlertGate({ status: "sent", started_at: "2026-12-03T07:10:00Z" }, now))
      .toBe("already-alerted");
    expect(delayAlertGate({ status: "sending", started_at: "2026-12-03T10:05:00Z" }, now))
      .toBe("in-progress");
    expect(delayAlertGate({ status: "sending", started_at: "2026-12-03T09:00:00Z" }, now))
      .toBeNull();
    expect(delayAlertGate({ status: "failed", started_at: "2026-12-03T07:10:00Z" }, now))
      .toBeNull();

    const alreadyAlerted = new Map<string, AlertCheckpoint>([
      ["2026-12-03-morning", { status: "sent", started_at: "2026-12-03T07:10:00Z" }],
    ]);
    expect(findOverdueSlots(["2026-12-03-morning"], emptyRuns, alreadyAlerted, now)).toEqual([]);

    const failedAlert = new Map<string, AlertCheckpoint>([
      ["2026-12-03-morning", { status: "failed", started_at: "2026-12-03T07:10:00Z" }],
    ]);
    expect(findOverdueSlots(["2026-12-03-morning"], emptyRuns, failedAlert, now)).toHaveLength(1);
  });

  it("respects once-daily frequency by never alerting on evening slots", () => {
    const now = new Date("2026-12-03T21:10:00Z"); // 00:10 Riyadh next day
    const candidates = recoverableDigestSlots(now, 1);
    expect(candidates).toEqual(["2026-12-03-morning"]);
  });
});

describe("Arabic delay report formatting", () => {
  it("formats Arabic delay durations naturally", () => {
    expect(formatDelayDuration(120)).toBe("ساعتين");
    expect(formatDelayDuration(135)).toBe("ساعتين و15 دقيقة");
    expect(formatDelayDuration(242)).toBe("4 ساعات ودقيقتين");
    expect(formatDelayDuration(562)).toBe("9 ساعات و22 دقيقة");
  });

  it("formats a complete Telegram HTML delay alert under the 4096-character limit", () => {
    const message = formatDelayReportMessage(
      {
        slot: "2026-12-02-evening",
        scheduledAt: "2026-12-02T17:00:00.000Z",
        delayMinutes: 195,
        runStatus: "not_started",
      },
      {
        slot_key: "2026-12-02-morning",
        finished_at: "2026-12-02T05:05:00.000Z",
      },
      new Date("2026-12-02T20:15:00.000Z"),
    );

    expect(message.length).toBeLessThan(4096);
    expect(message).toContain("تقرير تأخير تشغيل الرادار");
    expect(message).toContain("التقرير المسائي");
    expect(message).toContain("02/12/2026");
    expect(message).toContain("08:00 مساءً بتوقيت الرياض");
    expect(message).toContain("3 ساعات و15 دقيقة");
    expect(message).toContain("لم يبدأ التشغيل المجدول بعد");
    expect(message).toContain("آخر تقرير أُرسل بنجاح: التقرير الصباحي (02/12/2026) الساعة 08:05 بتوقيت الرياض");
    expect(message).toContain("23:15 بتوقيت الرياض");
  });
});