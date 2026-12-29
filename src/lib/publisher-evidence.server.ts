import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { recoverableDigestSlots, riyadhClock } from "./digest.logic";
import { ChannelHistoryForbiddenError, readChannelReceipts, type ChannelReceipt } from "./publisher-evidence-history.server";
import { classifyOwnerAlertDestination, sha256, verifyProbeChannelDestination } from "./publisher-evidence-channel.server";

export const PUBLISHER_PROBE_REVISION = "legacy-binding-read-only-v1-20261229";
type ProbePath = "managed" | "github-primary" | "github-watchdog" | "github-other" | "owner-manual";

/** Correlation labels only. They are NOT an independently authenticated runner identity. */
export function githubProbeSource(request: Request): ProbePath {
  const label = request.headers.get("X-Sanad-Publisher");
  return label === "github-primary" || label === "github-watchdog" ? label : "github-other";
}

// The migration is deliberately NOT included in this independently deployable probe.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

function dbBindingFingerprint() {
  try {
    const value = new URL(process.env["SUPABASE_URL"] ?? "");
    if (value.protocol !== "https:" || value.username || value.password || value.search || value.hash) return null;
    return sha256(value.origin + value.pathname.replace(/\/$/, ""));
  } catch { return null; }
}

type SafeRow = {
  slot_key: string; status: string; started_at: string | null; finished_at: string | null;
  opportunity_count: number; message_count: number;
};
async function readLegacyEvidence(slots: string[]) {
  try {
    const { data, error } = await db.from("radar_digest_runs")
      .select("slot_key,status,started_at,finished_at,opportunity_count,message_count")
      .in("slot_key", slots).order("slot_key").order("started_at").limit(100);
    if (error || !Array.isArray(data) || data.length >= 100) throw new Error("unverified");
    // Explicit allowlist. No user IDs, content, or raw database error fields.
    const rows = (data as SafeRow[]).map(row => ({
      slot: row.slot_key, status: row.status, started_at: row.started_at, finished_at: row.finished_at,
      opportunities: row.opportunity_count, messages: row.message_count,
    }));
    return { status: "read" as const, rows };
  } catch {
    return { status: "unverified" as const, rows: [] };
  }
}

async function readMigratedEvidence() {
  try {
    const [identity, locks, cutover] = await Promise.all([
      db.from("radar_channel_ledger_identity").select("ledger_id").eq("singleton", true).maybeSingle(),
      db.from("radar_channel_slot_locks").select("slot_key").limit(0),
      db.from("radar_channel_delivery_cutover").select("starts_at,channel_chat_id").limit(0),
    ]);
    if (identity.error || locks.error || cutover.error ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identity.data?.ledger_id ?? "")) {
      throw new Error("unverified");
    }
    return { status: "schema-readable" as const, ledger_identity_sha256: sha256(identity.data.ledger_id) };
  } catch {
    // Includes absent, inaccessible and incompatible schema. The independent
    // information_schema inventory is needed to distinguish these cases.
    return { status: "not-verified" as const, ledger_identity_sha256: null };
  }
}

/** This is an observation of a responding process only, never an approval or
 * proof of publisher exclusivity. It has no dependency on collection/claim/send. */
export async function readPublisherProbe(path: ProbePath, now = new Date()) {
  const day = riyadhClock(now).day;
  const previous = new Date(day + "T12:00:00Z");
  previous.setUTCDate(previous.getUTCDate() - 1);
  const slots = [...recoverableDigestSlots(now, 2), previous.toISOString().slice(0, 10) + "-article", day + "-article"];
  const [legacy, migrated, channel] = await Promise.all([
    readLegacyEvidence(slots),
    readMigratedEvidence(),
    verifyProbeChannelDestination().catch(() => null),
  ]);
  const audit = new Map<string, ChannelReceipt[]>();
  let historyStatus: "verified" | "forbidden-403" | "unverified" = "verified";
  try {
    await readChannelReceipts(slots, now, audit);
  } catch (error) {
    historyStatus = error instanceof ChannelHistoryForbiddenError ? "forbidden-403" : "unverified";
  }
  const observed = [...audit].map(([slot, receipts]) => ({
    slot, messages: receipts.map(item => ({ message_id: item.messageId, opportunities: item.opportunities })),
  }));
  const ownerAlert = await classifyOwnerAlertDestination(channel?.chatId);
  return {
    probe_revision: PUBLISHER_PROBE_REVISION,
    publisher_path_label: path,
    label_only_not_authenticated_runner_identity: true,
    deployment_metadata_required: true,
    checked_at: now.toISOString(), checked_slots: slots,
    database_binding_sha256: legacy.status === "read" ? dbBindingFingerprint() : null,
    legacy_checkpoint: legacy,
    migrated_ledger: migrated,
    channel_status: channel ? "verified" as const : "unverified" as const,
    expected_channel: "Radar_4_Jobs",
    canonical_channel_identity_sha256: channel ? sha256(channel.chatId) : null,
    // Numeric canonical channel is visible only to the authenticated owner
    // through the owner manual probe, never in a scheduler output.
    canonical_channel_id_owner_only: path === "owner-manual" ? channel?.chatId ?? null : null,
    canonical_channel_test_path: "direct-owner-test-not-claimed" as const,
    separate_owner_alert_path: ownerAlert,
    parser: "public-primary-header-audit-v1",
    history_status: historyStatus, observed,
    duplicate_primary_headers: observed.filter(item => item.messages.length > 1),
    deployment_worker_verified: false,
    all_publishers_independently_verified: false,
    cutoff_approval: false,
  };
}
