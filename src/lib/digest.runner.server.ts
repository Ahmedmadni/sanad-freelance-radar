import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { collectAllSources } from "./feeds.functions";
import { prepareTelegramChannelSender, verifyTelegramChannelDestination } from "./telegram-channel.server";
import { classifySourceError, safeSourceLabel } from "./source-health";
import { recoverableDigestSlots, riyadhClock, digestSlotGate, formatDigestParts, ChannelHistoryForbiddenError, cutoverCoversSlot, freshCutoverSlot, type SharedChannelCutover, type RadarFrequency } from "./digest.logic";
import { readChannelReceipts, type ChannelReceipt } from "./digest.history.server";
import { buildDailyArticleMessage } from "./daily-article.server";
import type { Source } from "./settings";
import type { Opportunity } from "./opportunities";

/** Generated Supabase schema types are updated by Lovable; new tables exist in the DB already. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;
const BATCH_SIZE = 100;
export type RadarPublisher = {
  path: "github-primary" | "github-watchdog" | "github-other" | "managed" | "owner-manual" | "unknown";
  runId?: string;
};
const unknownPublisher: RadarPublisher = { path: "unknown" };

type Preference = {
  user_id: string;
  enabled: boolean;
  sends_per_day: RadarFrequency;
  sources: Source[];
};
type Stored = {
  opportunity_id: string;
  title: string;
  source: string;
  url: string;
  description: string;
  currency: "SAR" | "USD" | null;
  budget_min: number;
  budget_max: number;
  employment: Opportunity["employment"] | null;
  work_mode: Opportunity["workMode"] | null;
  first_seen: string;
};

async function requireOk<T>(result: { data: T; error: { message: string } | null }, label: string): Promise<T> {
  if (result.error) throw new Error(label + ": " + result.error.message);
  return result.data;
}

function toRow(op: Opportunity, owner: string) {
  return {
    user_id: owner,
    opportunity_id: op.id,
    title: op.title.slice(0, 400),
    source: op.sourceName ?? op.platform,
    url: op.url,
    description: op.description.slice(0, 600),
    currency: op.budgetCurrency ?? null,
    budget_min: op.budgetMin,
    budget_max: op.budgetMax,
    employment: op.employment ?? null,
    work_mode: op.workMode ?? null,
    published_at: op.publishedAt ?? null,
  };
}

async function getPending(owner: string): Promise<Stored[]> {
  const entries: Stored[] = [];
  for (let start = 0; ; start += 500) {
    const rows = await requireOk<Stored[]>(
      await db.from("radar_found_opportunities")
        .select("opportunity_id,title,source,url,description,currency,budget_min,budget_max,employment,work_mode,first_seen")
        .eq("user_id", owner).is("notified_at", null)
        .order("first_seen", { ascending: true })
        .range(start, start + 499),
      "Read pending opportunities",
    );
    entries.push(...(rows ?? []));
    if (!rows || rows.length < 500) break;
  }
  return entries;
}

type Checkpoint = {
  user_id: string;
  slot_key: string;
  status: string;
  started_at: string | null;
  message_count?: number;
  dispatch_started?: boolean;
  observed_message_id?: number | null;
  telegram_chat_id?: string | null;
  telegram_message_ids?: number[];
};
const CHECKPOINT_FIELDS = "user_id,slot_key,status,started_at,message_count,dispatch_started,observed_message_id,telegram_chat_id,telegram_message_ids";

/** Only a row explicitly approved in the shared DB can activate this path.
 * getChat independently verifies the same canonical destination; no send. */
async function readSharedCutover() {
  return requireOk<SharedChannelCutover | null>(
    await db.from("radar_channel_delivery_cutover")
      .select("channel_chat_id,starts_at,confirmed_at,all_publishers_share_claim").eq("singleton", true).maybeSingle(),
    "Read shared channel cutover",
  );
}

export async function verifiedFreshCutoverSlots(slots: string[], now: Date): Promise<Map<string, string>> {
  const cutover = await readSharedCutover();
  const eligible = slots.filter((slot) => freshCutoverSlot(slot, now, cutover));
  if (!eligible.length || !cutover) return new Map();
  const destination = await verifyTelegramChannelDestination();
  if (destination.chatId !== cutover.channel_chat_id) throw new Error("Shared channel cutover destination mismatch");
  return new Map(eligible.map((slot) => [slot, cutover.channel_chat_id]));
}

async function checkReceiptAfterClaim(slot: string, now: Date) {
  try {
    const receipt = (await readChannelReceipts([slot], now)).get(slot);
    // In cutover mode the sender must still target the specifically confirmed
    // numeric channel, even if the public history is reachable.
    const cutover = await readSharedCutover();
    const requiredChatId = cutover && cutoverCoversSlot(slot, now, cutover) ? cutover.channel_chat_id : undefined;
    return { receipt, requiredChatId, history_mode: "public-history" as const };
  } catch (error) {
    if (!(error instanceof ChannelHistoryForbiddenError)) throw error;
    const positive = error.observed.get(slot);
    if (positive) return { receipt: positive, requiredChatId: undefined, history_mode: "public-history" as const };
    const requiredChatId = (await verifiedFreshCutoverSlots([slot], now)).get(slot);
    if (!requiredChatId) throw error;
    // Fresh cutover slot only: prior shared DB claim protects against other
    // upgraded writers. No history assumption or historical replay.
    return { receipt: undefined, requiredChatId, history_mode: "shared-cutover" as const };
  }
}

function channelGate(rows: Checkpoint[], now: Date) {
  const gates = rows.map((row) => digestSlotGate(row, now));
  return gates.includes("already-handled") ? "already-handled" as const :
    gates.includes("in-progress") ? "in-progress" as const : null;
}

async function claimSlot(owner: string, slot: string, now: Date, publisher: RadarPublisher): Promise<boolean> {
  const rows = await requireOk<Checkpoint[]>(
    await db.from("radar_digest_runs").select(CHECKPOINT_FIELDS).eq("slot_key", slot),
    "Read channel digest state",
  );
  if (channelGate(rows ?? [], now)) return false;
  const existing = (rows ?? []).find((row) => row.user_id === owner);
  if (existing) {
    let claim = db.from("radar_digest_runs")
      .update({ status: "sending", started_at: now.toISOString(), error: null, finished_at: null, delivery_guard_version: 1, publisher_path: publisher.path, publisher_run_id: publisher.runId ?? null })
      .eq("user_id", owner).eq("slot_key", slot).eq("status", existing.status);
    claim = existing.started_at
      ? claim.eq("started_at", existing.started_at)
      : claim.is("started_at", null);
    const { data: claimed, error: updateError } = await claim.select("slot_key");
    if (updateError?.code === "23505") return false;
    if (updateError) throw new Error("Recover digest state: " + updateError.message);
    if (!claimed || claimed.length !== 1) return false;
  } else {
    const { error: insertError } = await db.from("radar_digest_runs")
      .insert({ user_id: owner, slot_key: slot, status: "sending", started_at: now.toISOString(), delivery_guard_version: 1, publisher_path: publisher.path, publisher_run_id: publisher.runId ?? null });
    if (insertError) {
      if (insertError.code === "23505") return false;
      throw new Error("Claim digest slot: " + insertError.message);
    }
  }
  return true;
}

/** Fence every state change to the exact acquired lease. An old timed-out
 * worker must never mark dispatch or overwrite a newer claim. The DB trigger
 * additionally serializes the dispatch boundary against other owners. */
async function markStatus(owner: string, slot: string, lease: Date, patch: Record<string, unknown>) {
  const { data, error } = await db.from("radar_digest_runs")
    .update(patch).eq("user_id", owner).eq("slot_key", slot)
    .eq("status", "sending").eq("started_at", lease.toISOString()).select("slot_key");
  if (error) throw new Error("Save digest status: " + error.message);
  if (!Array.isArray(data) || data.length !== 1) throw new Error("Radar delivery lease lost; no replay");
}

async function recordObserved(owner: string, slot: string, now: Date, receipt: ChannelReceipt) {
  await markStatus(owner, slot, now, {
    status: "observed", opportunity_count: receipt.opportunities,
    message_count: 1, observed_message_id: receipt.messageId,
    finished_at: new Date().toISOString(), error: null,
  });
}

async function sendDueDigest(owner: string, slot: string, now: Date, publisher: RadarPublisher) {
  if (!(await claimSlot(owner, slot, now, publisher))) return { status: "in-progress" as const };
  let delivered = 0;
  let messageCount = 0;
  const messageIds: number[] = [];
  let telegramChatId: string | null = null;
  try {
    // Recheck immediately after the atomic claim. A different publisher may
    // have posted while the sources were being collected.
    const { receipt, requiredChatId, history_mode } = await checkReceiptAfterClaim(slot, now);
    if (receipt) {
      await recordObserved(owner, slot, now, receipt);
      return { status: "already-handled" as const, observed_message_id: receipt.messageId };
    }
    const pending = await getPending(owner);
    if (!pending.length) {
      await markStatus(owner, slot, now, {
        status: "empty", opportunity_count: 0, message_count: 0,
        finished_at: new Date().toISOString(), error: null,
      });
      return { status: "no-opportunities" as const, opportunities: 0, telegram_messages: 0, history_mode };
    }
    const items = pending.map((x) => ({
      id: x.opportunity_id,
      title: x.title, platform: x.source, url: x.url, description: x.description,
      budgetMin: x.budget_min, budgetMax: x.budget_max, budgetCurrency: x.currency,
      employment: x.employment ?? undefined, workMode: x.work_mode ?? undefined,
    }));
    const messages = formatDigestParts(items, slot);
    const sender = await prepareTelegramChannelSender(requiredChatId);
    for (const part of messages) {
      // Durable intent before the external side effect; a timeout/crash
      // thereafter must not permit an automatic second publication.
      await markStatus(owner, slot, now, { dispatch_started: true });
      const accepted = await sender.post(part.text);
      if ((telegramChatId && telegramChatId !== accepted.chatId) || messageIds.includes(accepted.messageId)) {
        throw new Error("Telegram receipt changed destination or repeated a message ID; reconcile before replay");
      }
      telegramChatId = accepted.chatId;
      messageIds.push(accepted.messageId);
      messageCount++;
      // Persist the verified receipt before marking opportunities notified.
      // A failure here or later leaves a durable intent, never a blind replay.
      await markStatus(owner, slot, now, {
        telegram_chat_id: telegramChatId, telegram_message_ids: messageIds,
        message_count: messageCount, dispatch_started: true,
      });
      // Mark each successfully sent chunk, so retrying never discards unsent work.
      for (let i = 0; i < part.ids.length; i += BATCH_SIZE) {
        await requireOk(
          await db.from("radar_found_opportunities").update({ notified_at: new Date().toISOString() })
            .eq("user_id", owner).in("opportunity_id", part.ids.slice(i, i + BATCH_SIZE)),
          "Save sent opportunities",
        );
      }
      delivered += part.ids.length;
      await markStatus(owner, slot, now, { opportunity_count: delivered, message_count: messageCount, dispatch_started: false });
    }
    await markStatus(owner, slot, now, {
      status: "sent", dispatch_started: false, opportunity_count: delivered,
      message_count: messageCount, telegram_chat_id: telegramChatId, telegram_message_ids: messageIds,
      finished_at: new Date().toISOString(), error: null,
    });
    return { status: "sent" as const, opportunities: delivered, telegram_messages: messageCount,
      telegram_message_ids: messageIds, history_mode };
  } catch (error) {
    await markStatus(owner, slot, now, {
      status: "failed", opportunity_count: delivered, message_count: messageCount,
      finished_at: new Date().toISOString(),
      error: error instanceof Error ? error.message.slice(0, 250) : "Unknown error",
    }).catch(() => undefined);
    throw error;
  }
}

/**
 * One accounting article per Riyadh day from ahmedelmadni.com, claimed in the
 * same checkpoint table as digests (slot YYYY-MM-DD-article) so scheduler
 * retries never post it twice. Failures are recorded and retried next run
 * without failing an already-delivered job digest.
 */
async function sendDailyArticle(owner: string, now: Date, publisher: RadarPublisher) {
  const { day, hour } = riyadhClock(now);
  if (hour < 8) return { status: "not-due" as const, slot: day + "-article" };
  const slot = day + "-article";
  if (!(await claimSlot(owner, slot, now, publisher))) {
    return { status: "already-handled" as const, slot };
  }
  try {
    const { receipt, requiredChatId, history_mode } = await checkReceiptAfterClaim(slot, now);
    if (receipt) {
      await recordObserved(owner, slot, now, receipt);
      return { status: "already-handled" as const, slot };
    }
    const message = await buildDailyArticleMessage(day);
    if (!message) {
      await markStatus(owner, slot, now, {
        status: "empty", opportunity_count: 0, message_count: 0,
        finished_at: new Date().toISOString(), error: null,
      });
      return { status: "not-started" as const, slot };
    }
    const sender = await prepareTelegramChannelSender(requiredChatId);
    await markStatus(owner, slot, now, { dispatch_started: true });
    const accepted = await sender.post(message);
    await markStatus(owner, slot, now, {
      status: "sent", dispatch_started: false, opportunity_count: 0, message_count: 1,
      telegram_chat_id: accepted.chatId, telegram_message_ids: [accepted.messageId],
      finished_at: new Date().toISOString(), error: null,
    });
    return { status: "sent" as const, slot, message_id: accepted.messageId, history_mode };
  } catch (error) {
    await markStatus(owner, slot, now, {
      status: "failed", opportunity_count: 0, message_count: 0,
      finished_at: new Date().toISOString(),
      error: error instanceof Error ? error.message.slice(0, 250) : "Unknown error",
    }).catch(() => undefined);
    return { status: "failed" as const, slot };
  }
}

/**
 * Recoverable twice-daily server-side scan. GitHub Actions invokes it
 * with a separate cron credential; it is NOT a browser-accessible server function.
 */
export async function runBackgroundRadar(now = new Date(), publisher: RadarPublisher = unknownPublisher) {
  // Broadcast only the confirmed owner’s single report; avoid duplicate posts
  // if extra Auth accounts or preferences are ever added to the database.
  const expectedId = process.env["SANAD_OWNER_USER_ID"]?.trim();
  const expectedEmail = process.env["SANAD_OWNER_EMAIL"]?.trim().toLowerCase();
  if (!expectedId && !expectedEmail) throw new Error("The radar owner must be configured");

  const { data: usersPage, error: usersError } = await db.auth.admin.listUsers({
    page: 1, perPage: 100,
  });
  if (usersError) throw new Error("Could not verify radar owner");
  const owners = (usersPage?.users ?? []).filter((user: { id: string; email?: string }) =>
    (!expectedId || user.id === expectedId) &&
    (!expectedEmail || user.email?.trim().toLowerCase() === expectedEmail),
  );
  if (owners.length !== 1) throw new Error("Could not uniquely identify radar owner");

  const ownerId: string = owners[0].id;
  const configs = await requireOk<Preference[]>(
    await db.from("radar_digest_preferences")
      .select("user_id,enabled,sends_per_day,sources")
      .eq("user_id", ownerId).eq("enabled", true).limit(1),
    "Read digest preferences",
  );
  const results: unknown[] = [];
  const unverifiedPriorSlots = new Set<string>();
  const historyWithheldSlots = new Set<string>();
  for (const config of configs ?? []) {
    // Find missed slots across the previous day as well as today's due slots.
    // A scheduler run at e.g. 02:00 Riyadh can now recover yesterday evening.
    const candidates = recoverableDigestSlots(now, config.sends_per_day);
    const checkpoints = await requireOk<Checkpoint[]>(
      await db.from("radar_digest_runs").select(CHECKPOINT_FIELDS)
        .in("slot_key", [...candidates, riyadhClock(now).day + "-article"]),
      "Check channel reports before scanning",
    );
    // Historical sent rows are terminal for replay, but are not proof of
    // intended channel acceptance. Surface them without rewriting history.
    for (const row of checkpoints ?? []) {
      if (row.status === "sent" && !row.observed_message_id && !(row.telegram_message_ids?.length)) {
        unverifiedPriorSlots.add(row.slot_key);
      }
    }
    const missing = candidates.filter((slot) => !channelGate(
      (checkpoints ?? []).filter((row) => row.slot_key === slot), now,
    ));
    // An earlier send from a different owner/deployment may be visible in
    // Telegram but absent from this database (#192). Reconcile before collect.
    // Also reconcile previously ambiguous failed dispatches if a visible
    // receipt now exists; never convert an active multi-part sender to done.
    const uncertain = candidates.filter((slot) => !missing.includes(slot) &&
      channelGate((checkpoints ?? []).filter((row) => row.slot_key === slot), now) === "in-progress" &&
      (checkpoints ?? []).some((row) => row.slot_key === slot && row.status === "failed" &&
        (row.dispatch_started || (row.message_count ?? 0) > 0)));
    // History failure for an already-blocked uncertain send leaves it blocked.
    // For any missing slot we must have verified coverage before proceeding.
    const receipts = await readChannelReceipts([...missing, ...uncertain], now).catch(async (error) => {
      if (!(error instanceof ChannelHistoryForbiddenError)) {
        if (missing.length) throw error;
        return new Map<string, ChannelReceipt>();
      }
      const observed = new Map(error.observed);
      const unresolved = missing.filter((slot) => !observed.has(slot));
      if (unresolved.length) {
        const eligible = await verifiedFreshCutoverSlots([...candidates, riyadhClock(now).day + "-article"], now);
        if (!eligible.size && !observed.size) throw error;
        // A positive verified page is never discarded just because a later
        // page was forbidden. Only fresh unresolved slots may use the claim.
        for (const slot of unresolved) if (!eligible.has(slot)) historyWithheldSlots.add(slot);
      }
      return observed;
    });
    const observed = [];
    const unhandled = [];
    for (const slot of uncertain) {
      const receipt = receipts.get(slot);
      if (!receipt) continue;
      for (const row of (checkpoints ?? []).filter((entry) => entry.slot_key === slot && entry.status === "failed")) {
        // Only failed rows can be reconciled. A concurrent change cannot be overwritten.
        let update = db.from("radar_digest_runs").update({
          status: "observed", observed_message_id: receipt.messageId,
          opportunity_count: receipt.opportunities, message_count: Math.max(1, row.message_count ?? 0),
          finished_at: new Date().toISOString(), error: null,
        }).eq("user_id", row.user_id).eq("slot_key", slot).eq("status", "failed");
        update = row.started_at ? update.eq("started_at", row.started_at) : update.is("started_at", null);
        await requireOk(await update, "Reconcile prior dispatch");
      }
      observed.push({
        status: "already-handled", slot, observed_message_id: receipt.messageId,
        discovered: 0, sources_ok: 0, sources_failed: 0, skipped_collection: true, checked_slots: 1,
      });
    }
    for (const slot of missing) {
      if (historyWithheldSlots.has(slot)) continue;
      const receipt = receipts.get(slot);
      if (!receipt) { unhandled.push(slot); continue; }
      const claimed = await claimSlot(config.user_id, slot, now, publisher);
      if (claimed) await recordObserved(config.user_id, slot, now, receipt);
      observed.push({
        status: "already-handled", slot, observed_message_id: receipt.messageId,
        discovered: 0, sources_ok: 0, sources_failed: 0,
        skipped_collection: true, checked_slots: 1,
      });
    }
    if (!unhandled.length) {
      const article = await sendDailyArticle(config.user_id, now, publisher);
      if (observed.length) {
        results.push(...observed.map((row) => ({
          ...row, article_status: article.status, article_slot: article.slot,
          article_message_id: "message_id" in article ? article.message_id : undefined,
        article_history_mode: "history_mode" in article ? article.history_mode : undefined,
        })));
      } else {
        results.push({
          status: (candidates.some((slot) => historyWithheldSlots.has(slot) || channelGate(
            (checkpoints ?? []).filter((row) => row.slot_key === slot), now,
          ) === "in-progress")) ? "in-progress" : "already-handled", discovered: 0,
          sources_ok: 0, sources_failed: 0, skipped_collection: true,
          checked_slots: candidates.length,
          article_status: article.status, article_slot: article.slot,
          article_message_id: "message_id" in article ? article.message_id : undefined,
        article_history_mode: "history_mode" in article ? article.history_mode : undefined,
        });
      }
      continue;
    }

    const sources = Array.isArray(config.sources) ? config.sources : [];
    const sanitizedSources = sources.slice(0, 20).filter(
      (s): s is Source => typeof s?.url === "string" && /^https?:\/\//.test(s.url) &&
        typeof s.name === "string" && (s.type === "RSS" || s.type === "Webhook"),
    );
    const collection = await collectAllSources(sanitizedSources, Number.MAX_SAFE_INTEGER);
    if (!collection.statuses.some((s) => s.ok)) {
      throw new Error("All opportunity sources are unavailable; no incomplete digest will be sent");
    }

    const opportunities = collection.items;
    for (let start = 0; start < opportunities.length; start += BATCH_SIZE) {
      await requireOk(
        await db.from("radar_found_opportunities")
          .upsert(opportunities.slice(start, start + BATCH_SIZE).map((o) => toRow(o, config.user_id)), {
            onConflict: "user_id,opportunity_id", ignoreDuplicates: true,
          }),
        "Store discovered opportunities",
      );
    }
    // Collect once, then deliver every outstanding period. On recovery runs,
    // earlier missed slots are published before the current period.
    // Keep article outcomes as metadata: scheduler gates validate digest statuses only.
    const digestResults = [];
    for (const slot of unhandled) {
      const summary = await sendDueDigest(config.user_id, slot, now, publisher);
      digestResults.push({
        ...summary,
        discovered: opportunities.length,
        sources_ok: collection.statuses.filter((s) => s.ok).length,
        sources_failed: collection.statuses.filter((s) => !s.ok).length,
        sources_partial: collection.statuses.filter((s) => s.partial).length,
        partial_sources: collection.statuses.filter((s) => s.partial).map((s) => ({
          name: safeSourceLabel(s.name),
          failed_requests: s.failedRequests ?? 0,
        })),
        // Safe fixed codes give accurate diagnostics without logging remote URLs.
        failed_sources: collection.statuses.filter((s) => !s.ok).map((s) => ({
          name: safeSourceLabel(s.name),
          reason: classifySourceError(s.error),
        })),
        slot,
        recovery: slot.slice(0, 10) !== riyadhClock(now).day,
        skipped_collection: false,
      });
    }
    const article = await sendDailyArticle(config.user_id, now, publisher);
    results.push(
      ...[...observed, ...digestResults].map((digest) => ({
        ...digest,
        article_status: article.status,
        article_slot: article.slot,
        article_message_id: "message_id" in article ? article.message_id : undefined,
        article_history_mode: "history_mode" in article ? article.history_mode : undefined,
      })),
    );
  }
  return { contract_version: 2 as const, delivery_evidence_version: 1 as const,
    timestamp: now.toISOString(), owner_count: configs?.length ?? 0, results,
    unverified_prior_slots: [...unverifiedPriorSlots].sort(),
    history_withheld_slots: [...historyWithheldSlots].sort(),
  };
}
