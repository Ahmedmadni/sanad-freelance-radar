import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { postTelegramChannel } from "./telegram-channel.server";
import { recoverableDigestSlots, digestSlotGate, type RadarFrequency } from "./digest.logic";
import {
  DELAY_THRESHOLD_MS,
  delayAlertGate,
  findOverdueSlots,
  formatDelayReportMessage,
  type AlertCheckpoint,
  type LastSentSummary,
  type OverdueSlot,
  type RunCheckpoint,
} from "./delay-report.logic";

/** Generated Supabase schema types are updated by Lovable after migrations. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

type Preference = {
  user_id: string;
  enabled: boolean;
  sends_per_day: RadarFrequency;
};

async function resolveOwnerId(): Promise<string> {
  const expectedId = process.env["SANAD_OWNER_USER_ID"]?.trim();
  const expectedEmail = process.env["SANAD_OWNER_EMAIL"]?.trim().toLowerCase();
  if (!expectedId && !expectedEmail) throw new Error("The radar owner must be configured");

  const { data: usersPage, error } = await db.auth.admin.listUsers({ page: 1, perPage: 100 });
  if (error) throw new Error("Could not verify radar owner");
  const owners = (usersPage?.users ?? []).filter((user: { id: string; email?: string }) =>
    (!expectedId || user.id === expectedId) &&
    (!expectedEmail || user.email?.trim().toLowerCase() === expectedEmail),
  );
  if (owners.length !== 1) throw new Error("Could not uniquely identify radar owner");
  return owners[0].id as string;
}

async function claimDelayAlert(owner: string, overdue: OverdueSlot, now: Date): Promise<boolean> {
  const { data: existing, error } = await db.from("radar_delay_alerts")
    .select("status,started_at")
    .eq("user_id", owner).eq("slot_key", overdue.slot).maybeSingle();
  if (error) throw new Error("Read delay alert state: " + error.message);
  if (delayAlertGate(existing, now) !== null) return false;

  if (existing) {
    let claim = db.from("radar_delay_alerts")
      .update({
        status: "sending",
        delay_minutes: overdue.delayMinutes,
        run_status: overdue.runStatus,
        started_at: now.toISOString(),
        sent_at: null,
        error: null,
      })
      .eq("user_id", owner).eq("slot_key", overdue.slot).eq("status", existing.status);
    claim = existing.started_at
      ? claim.eq("started_at", existing.started_at)
      : claim.is("started_at", null);
    const { data: claimed, error: updateError } = await claim.select("slot_key");
    if (updateError) throw new Error("Claim retry delay alert: " + updateError.message);
    return Boolean(claimed && claimed.length === 1);
  }

  const { error: insertError } = await db.from("radar_delay_alerts").insert({
    user_id: owner,
    slot_key: overdue.slot,
    status: "sending",
    delay_minutes: overdue.delayMinutes,
    run_status: overdue.runStatus,
    started_at: now.toISOString(),
  });
  if (insertError) {
    if (insertError.code === "23505") return false;
    throw new Error("Claim delay alert: " + insertError.message);
  }
  return true;
}

async function markDelayAlert(owner: string, slot: string, patch: Record<string, unknown>) {
  const { error } = await db.from("radar_delay_alerts")
    .update(patch).eq("user_id", owner).eq("slot_key", slot);
  if (error) throw new Error("Save delay alert status: " + error.message);
}

/**
 * Independent server-side monitor that checks whether any scheduled radar slot
 * is overdue by 2+ hours and sends a single Arabic delay report to @Radar_4_Jobs.
 */
export async function runRadarDelayCheck(now = new Date(), thresholdMs = DELAY_THRESHOLD_MS) {
  const ownerId = await resolveOwnerId();
  const { data: config, error: prefError } = await db.from("radar_digest_preferences")
    .select("user_id,enabled,sends_per_day")
    .eq("user_id", ownerId).eq("enabled", true).maybeSingle() as {
      data: Preference | null;
      error: { message: string } | null;
    };
  if (prefError) throw new Error("Read digest preferences: " + prefError.message);
  if (!config) {
    return {
      timestamp: now.toISOString(),
      checked_slots: 0,
      overdue_count: 0,
      alerts_sent: 0,
      results: [] as Array<{ slot: string; status: string; delay_minutes: number }>,
    };
  }

  const candidates = recoverableDigestSlots(now, config.sends_per_day);
  const [{ data: runs, error: runsError }, { data: alerts, error: alertsError }, { data: lastSent, error: lastError }] =
    await Promise.all([
      db.from("radar_digest_runs")
        .select("slot_key,status,started_at,message_count,dispatch_started")
        .in("slot_key", candidates),
      db.from("radar_delay_alerts")
        .select("slot_key,status,started_at")
        .eq("user_id", ownerId).in("slot_key", candidates),
      db.from("radar_digest_runs")
        .select("slot_key,finished_at")
        .eq("user_id", ownerId).eq("status", "sent")
        .order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
  if (runsError) throw new Error("Read digest runs: " + runsError.message);
  if (alertsError) throw new Error("Read delay alerts: " + alertsError.message);
  if (lastError) throw new Error("Read last sent digest: " + lastError.message);

  const runsBySlot = new Map<string, RunCheckpoint>();
  for (const row of (runs ?? []) as Array<RunCheckpoint & { slot_key: string; message_count?: number; dispatch_started?: boolean }>) {
    const existing = runsBySlot.get(row.slot_key);
    // A terminal or uncertain delivery from any account beats a missing/failed row.
    if (!existing || digestSlotGate(row, now)) runsBySlot.set(row.slot_key, row);
  }
  const alertsBySlot = new Map<string, AlertCheckpoint>(
    (alerts ?? []).map((row: { slot_key: string; status: string; started_at: string | null }) =>
      [row.slot_key, row]),
  );

  const overdueSlots = findOverdueSlots(candidates, runsBySlot, alertsBySlot, now, thresholdMs);
  const results: Array<{ slot: string; status: string; delay_minutes: number }> = [];
  let alertsSent = 0;

  for (const overdue of overdueSlots) {
    if (!(await claimDelayAlert(ownerId, overdue, now))) {
      results.push({ slot: overdue.slot, status: "already-alerted", delay_minutes: overdue.delayMinutes });
      continue;
    }
    try {
      const message = formatDelayReportMessage(overdue, (lastSent ?? null) as LastSentSummary | null, now);
      await postTelegramChannel(message);
      await markDelayAlert(ownerId, overdue.slot, {
        status: "sent",
        sent_at: new Date().toISOString(),
        error: null,
      });
      alertsSent++;
      results.push({ slot: overdue.slot, status: "sent", delay_minutes: overdue.delayMinutes });
    } catch (error) {
      await markDelayAlert(ownerId, overdue.slot, {
        status: "failed",
        error: error instanceof Error ? error.message.slice(0, 250) : "Unknown error",
      });
      throw error;
    }
  }

  return {
    timestamp: now.toISOString(),
    checked_slots: candidates.length,
    overdue_count: overdueSlots.length,
    alerts_sent: alertsSent,
    results,
  };
}