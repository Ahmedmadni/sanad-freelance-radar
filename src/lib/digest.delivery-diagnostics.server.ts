import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { readChannelReceipts, type ChannelReceipt } from "./digest.history.server";
import { ChannelHistoryForbiddenError, recoverableDigestSlots, riyadhClock } from "./digest.logic";
import { verifyTelegramChannelDestination } from "./telegram-channel.server";
import type { RadarPublisher } from "./digest.runner.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

/** The workflow headers are correlation labels, not proof of identity.
 * Authorization must occur before this function is called. */
export function githubPublisher(request: Request): RadarPublisher {
  const raw = request.headers.get("X-Sanad-Publisher");
  const path = raw === "github-primary" || raw === "github-watchdog" ? raw : "github-other";
  const runId = request.headers.get("X-Sanad-Run-Id") ?? "";
  return { path, runId: /^\d{1,20}$/.test(runId) ? runId : undefined };
}

type LedgerRow = {
  slot_key: string; status: string; started_at: string | null; finished_at: string | null;
  opportunity_count: number; message_count: number; dispatch_started: boolean;
  observed_message_id: number | null; telegram_message_ids: number[];
  publisher_path: string; publisher_run_id: string | null;
};

/** Read-only probe for the actual worker and its actual shared database. No
 * source collection, claim, send, SQL mutation or opportunity payloads. */
export async function readPublisherEvidence(publisher: RadarPublisher, now = new Date()) {
  const slots = [...recoverableDigestSlots(now, 2), riyadhClock(now).day + "-article"];
  const [identity, locks, ledger, cutover, destination] = await Promise.all([
    db.from("radar_channel_ledger_identity").select("ledger_id").eq("singleton", true).single(),
    db.from("radar_channel_slot_locks").select("slot_key").in("slot_key", slots),
    db.from("radar_digest_runs")
      .select("slot_key,status,started_at,finished_at,opportunity_count,message_count,dispatch_started,observed_message_id,telegram_message_ids,publisher_path,publisher_run_id")
      .in("slot_key", slots),
    db.from("radar_channel_delivery_cutover").select("starts_at,confirmed_at,channel_chat_id,all_publishers_share_claim").eq("singleton", true).maybeSingle(),
    verifyTelegramChannelDestination(),
  ]);
  if (identity.error || locks.error || ledger.error || cutover.error ||
      !/^[0-9a-f-]{36}$/i.test(identity.data?.ledger_id ?? "") ||
      !Array.isArray(locks.data) || !Array.isArray(ledger.data)) throw new Error("Publisher ledger evidence unavailable");

  const audit = new Map<string, ChannelReceipt[]>();
  let historyStatus: "verified" | "forbidden-403" | "unverified" = "verified";
  try {
    await readChannelReceipts(slots, now, audit);
  } catch (error) {
    historyStatus = error instanceof ChannelHistoryForbiddenError ? "forbidden-403" : "unverified";
  }
  const observed = [...audit].map(([slot, entries]) => ({
    slot, messages: entries.map(entry => ({ message_id: entry.messageId, opportunities: entry.opportunities })),
  }));
  return {
    delivery_guard: "channel-slot-v1", receipt_guard: "telegram-ack-v1", contract_version: 2,
    dispatch_fence: "lease-v1", parser: "public-primary-header-audit-v1",
    publisher_path: publisher.path, publisher_run_id: publisher.runId ?? null,
    checked_at: now.toISOString(), checked_slots: slots, expected_channel: destination.username,
    ledger_identity: identity.data.ledger_id,
    claimed_slots: locks.data.map((entry: { slot_key: string }) => entry.slot_key).sort(),
    ledger_rows: (ledger.data as LedgerRow[]).map(row => ({
      slot: row.slot_key, status: row.status, started_at: row.started_at, finished_at: row.finished_at,
      opportunities: row.opportunity_count, message_count: row.message_count,
      dispatch_started: row.dispatch_started, observed_message_id: row.observed_message_id,
      telegram_message_ids: row.telegram_message_ids, publisher_path: row.publisher_path, publisher_run_id: row.publisher_run_id,
    })),
    history_status: historyStatus, observed, duplicate_primary_headers: observed.filter(entry => entry.messages.length > 1),
    cutover: cutover.data ? {
      starts_at: cutover.data.starts_at, confirmed_at: cutover.data.confirmed_at,
      operator_attestation: cutover.data.all_publishers_share_claim === true,
      channel_matches: destination.chatId === cutover.data.channel_chat_id,
    } : null,
    // One response proves only this worker. Compare independently collected
    // evidence from every enabled publisher before making an attestation.
    all_publishers_independently_verified: false,
  };
}
