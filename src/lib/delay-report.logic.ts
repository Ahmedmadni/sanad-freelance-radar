import { digestSlotGate, escapeTelegramHtml } from "./digest.logic";

/** Alert when a scheduled Riyadh digest slot is still unsent 2+ hours past its due time. */
export const DELAY_THRESHOLD_HOURS = 2;
export const DELAY_THRESHOLD_MS = DELAY_THRESHOLD_HOURS * 60 * 60 * 1000;
const ACTIVE_ALERT_MS = 30 * 60 * 1000;

export type DelayedRunStatus = "not_started" | "failed" | "stalled";

export type RunCheckpoint = {
  status: string;
  started_at: string | null;
};

export type AlertCheckpoint = {
  status: string;
  started_at: string | null;
};

export type OverdueSlot = {
  slot: string;
  scheduledAt: string;
  delayMinutes: number;
  runStatus: DelayedRunStatus;
};

export type LastSentSummary = {
  slot_key: string;
  finished_at: string | null;
};

const SLOT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})-(morning|evening)$/;

/**
 * Convert a Riyadh digest slot key into its exact scheduled UTC timestamp.
 * Morning = 08:00 Asia/Riyadh (05:00 UTC), Evening = 20:00 Asia/Riyadh (17:00 UTC).
 */
export function slotScheduledAt(slot: string): Date | null {
  const match = SLOT_PATTERN.exec(slot);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcHour = match[4] === "morning" ? 5 : 17;
  const date = new Date(Date.UTC(year, month - 1, day, utcHour, 0, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Prevent duplicate delay reports for the same overdue slot. */
export function delayAlertGate(
  existing: AlertCheckpoint | null,
  now: Date,
): "already-alerted" | "in-progress" | null {
  if (existing?.status === "sent") return "already-alerted";
  if (existing?.status !== "sending" || !existing.started_at) return null;
  const elapsed = now.getTime() - new Date(existing.started_at).getTime();
  return Number.isFinite(elapsed) && elapsed >= -60_000 && elapsed < ACTIVE_ALERT_MS
    ? "in-progress"
    : null;
}

/**
 * Return every candidate slot that is still unsent, not actively sending,
 * not already alerted, and past its scheduled time by at least thresholdMs.
 */
export function findOverdueSlots(
  candidates: string[],
  runsBySlot: ReadonlyMap<string, RunCheckpoint>,
  alertsBySlot: ReadonlyMap<string, AlertCheckpoint>,
  now: Date,
  thresholdMs = DELAY_THRESHOLD_MS,
): OverdueSlot[] {
  const overdue: OverdueSlot[] = [];
  for (const slot of candidates) {
    const scheduled = slotScheduledAt(slot);
    if (!scheduled) continue;
    const delayMs = now.getTime() - scheduled.getTime();
    if (delayMs < thresholdMs) continue;

    const run = runsBySlot.get(slot) ?? null;
    if (digestSlotGate(run, now) !== null) continue;

    const alert = alertsBySlot.get(slot) ?? null;
    if (delayAlertGate(alert, now) !== null) continue;

    const runStatus: DelayedRunStatus = !run
      ? "not_started"
      : run.status === "failed"
        ? "failed"
        : "stalled";

    overdue.push({
      slot,
      scheduledAt: scheduled.toISOString(),
      delayMinutes: Math.floor(delayMs / 60_000),
      runStatus,
    });
  }
  return overdue;
}

function arabicUnit(count: number, one: string, two: string, few: string, many: string): string {
  if (count === 1) return one;
  if (count === 2) return two;
  if (count >= 3 && count <= 10) return count + " " + few;
  return count + " " + many;
}

/** Format elapsed delay minutes into clear Arabic duration text. */
export function formatDelayDuration(delayMinutes: number): string {
  const safe = Math.max(0, Math.floor(delayMinutes));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(arabicUnit(hours, "ساعة واحدة", "ساعتين", "ساعات", "ساعة"));
  if (minutes > 0) parts.push(arabicUnit(minutes, "دقيقة واحدة", "دقيقتين", "دقائق", "دقيقة"));
  return parts.length ? parts.join(" و") : "أقل من دقيقة";
}

function riyadhDateTime(date: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const val = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: val("day") + "/" + val("month") + "/" + val("year"),
    time: val("hour") + ":" + val("minute"),
  };
}

function slotLabel(slot: string): { period: string; date: string; scheduledText: string } {
  const match = SLOT_PATTERN.exec(slot);
  if (!match) {
    return {
      period: "التقرير الدوري",
      date: escapeTelegramHtml(slot.slice(0, 48)),
      scheduledText: "غير محدد",
    };
  }
  const isMorning = match[4] === "morning";
  return {
    period: isMorning ? "التقرير الصباحي" : "التقرير المسائي",
    date: match[3] + "/" + match[2] + "/" + match[1],
    scheduledText: isMorning ? "08:00 صباحاً بتوقيت الرياض" : "08:00 مساءً بتوقيت الرياض",
  };
}

const STATUS_TEXT: Record<DelayedRunStatus, string> = {
  not_started: "لم يبدأ التشغيل المجدول بعد",
  failed: "تعذر إكمال آخر محاولة تشغيل",
  stalled: "توقف التشغيل قبل اكتمال الإرسال",
};

/** Format a Telegram HTML delay alert for @Radar_4_Jobs without exposing internals. */
export function formatDelayReportMessage(
  overdue: OverdueSlot,
  lastSent: LastSentSummary | null,
  now: Date,
): string {
  const info = slotLabel(overdue.slot);
  const checked = riyadhDateTime(now);
  const lines = [
    "⚠️ <b>سند | تقرير تأخير تشغيل الرادار</b>",
    "━━━━━━━━━━━━",
    "📅 التقرير المتأخر: <b>" + info.period + "</b> (" + info.date + ")",
    "⏰ الموعد المقرر: " + info.scheduledText,
    "⏳ مدة التأخير حتى الآن: <b>" + formatDelayDuration(overdue.delayMinutes) + "</b>",
    "📌 حالة التشغيل: " + STATUS_TEXT[overdue.runStatus],
  ];

  if (lastSent) {
    const lastInfo = slotLabel(lastSent.slot_key);
    const lastTime = lastSent.finished_at
      ? " الساعة " + riyadhDateTime(new Date(lastSent.finished_at)).time + " بتوقيت الرياض"
      : "";
    lines.push("✅ آخر تقرير أُرسل بنجاح: " + lastInfo.period + " (" + lastInfo.date + ")" + lastTime);
  }

  lines.push(
    "🕒 وقت الرصد: " + checked.time + " بتوقيت الرياض (" + checked.date + ")",
    "",
    "🔄 <i>سيُرسل تقرير الفرص تلقائياً فور استئناف التشغيل دون فقدان الفرص الجديدة.</i>",
  );
  return lines.join("\n");
}