import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { collectAllSources } from "./feeds.functions";
import { postTelegramChannel } from "./telegram-channel.server";
import { classifySourceError, safeSourceLabel } from "./source-health";
import { recoverableDigestSlots, riyadhClock, digestSlotGate, formatDigestParts, type RadarFrequency } from "./digest.logic";
import { buildDailyArticleMessage } from "./daily-article.server";
import type { Source } from "./settings";
import type { Opportunity } from "./opportunities";

/** Generated Supabase schema types are updated by Lovable; new tables exist in the DB already. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;
const BATCH_SIZE = 100;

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

async function claimSlot(owner: string, slot: string, now: Date): Promise<boolean> {
  const { data: existing, error } = await db.from("radar_digest_runs")
    .select("status,started_at")
    .eq("user_id", owner).eq("slot_key", slot).maybeSingle();
  if (error) throw new Error("Read digest state: " + error.message);
  // Preserve both sent and active-slot protection even if the preflight check raced.
  if (digestSlotGate(existing, now)) return false;

  if (existing) {
    // Compare-and-swap the observed checkpoint. With two schedulers, simply
    // writing "sending" would let them both reclaim the same failed/stale slot.
    let claim = db.from("radar_digest_runs")
      .update({ status: "sending", started_at: now.toISOString(), error: null, finished_at: null })
      .eq("user_id", owner).eq("slot_key", slot)
      .eq("status", existing.status);
    claim = existing.started_at
      ? claim.eq("started_at", existing.started_at)
      : claim.is("started_at", null);
    const { data: claimed, error: updateError } = await claim.select("slot_key");
    if (updateError) throw new Error("Recover digest state: " + updateError.message);
    if (!claimed || claimed.length !== 1) return false;
  } else {
    const { error: insertError } = await db.from("radar_digest_runs")
      .insert({ user_id: owner, slot_key: slot, status: "sending" });
    if (insertError) {
      if (insertError.code === "23505") return false;
      throw new Error("Claim digest slot: " + insertError.message);
    }
  }
  return true;
}

async function markStatus(owner: string, slot: string, patch: Record<string, unknown>) {
  const { error } = await db.from("radar_digest_runs")
    .update(patch).eq("user_id", owner).eq("slot_key", slot);
  if (error) throw new Error("Save digest status: " + error.message);
}

async function sendDueDigest(owner: string, slot: string, now: Date) {
  if (!(await claimSlot(owner, slot, now))) return { status: "already-handled" as const };
  let delivered = 0;
  let messageCount = 0;
  try {
    const pending = await getPending(owner);
    const items = pending.map((x) => ({
      id: x.opportunity_id,
      title: x.title, platform: x.source, url: x.url, description: x.description,
      budgetMin: x.budget_min, budgetMax: x.budget_max, budgetCurrency: x.currency,
      employment: x.employment ?? undefined, workMode: x.work_mode ?? undefined,
    }));
    const messages = formatDigestParts(items, slot);
    for (const part of messages) {
      await postTelegramChannel(part.text);
      messageCount++;
      // Mark each successfully sent chunk, so retrying never discards unsent work.
      for (let i = 0; i < part.ids.length; i += BATCH_SIZE) {
        await requireOk(
          await db.from("radar_found_opportunities").update({ notified_at: new Date().toISOString() })
            .eq("user_id", owner).in("opportunity_id", part.ids.slice(i, i + BATCH_SIZE)),
          "Save sent opportunities",
        );
      }
      delivered += part.ids.length;
      await markStatus(owner, slot, { opportunity_count: delivered, message_count: messageCount });
    }
    await markStatus(owner, slot, {
      status: "sent", opportunity_count: delivered,
      message_count: messageCount, finished_at: new Date().toISOString(), error: null,
    });
    return { status: "sent" as const, opportunities: delivered, telegram_messages: messageCount };
  } catch (error) {
    await markStatus(owner, slot, {
      status: "failed", opportunity_count: delivered, message_count: messageCount,
      finished_at: new Date().toISOString(),
      error: error instanceof Error ? error.message.slice(0, 250) : "Unknown error",
    });
    throw error;
  }
}

/**
 * One accounting article per Riyadh day from ahmedelmadni.com, claimed in the
 * same checkpoint table as digests (slot YYYY-MM-DD-article) so scheduler
 * retries never post it twice. Failures are recorded and retried next run
 * without failing an already-delivered job digest.
 */
async function sendDailyArticle(owner: string, now: Date) {
  const { day, hour } = riyadhClock(now);
  if (hour < 8) return { status: "not-due" as const, slot: day + "-article" };
  const slot = day + "-article";
  if (!(await claimSlot(owner, slot, now))) {
    return { status: "already-handled" as const, slot };
  }
  try {
    const message = await buildDailyArticleMessage(day);
    if (!message) {
      await markStatus(owner, slot, {
        status: "sent", opportunity_count: 0, message_count: 0,
        finished_at: new Date().toISOString(), error: null,
      });
      return { status: "not-started" as const, slot };
    }
    await postTelegramChannel(message);
    await markStatus(owner, slot, {
      status: "sent", opportunity_count: 0, message_count: 1,
      finished_at: new Date().toISOString(), error: null,
    });
    return { status: "sent" as const, slot };
  } catch (error) {
    await markStatus(owner, slot, {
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
export async function runBackgroundRadar(now = new Date()) {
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
  for (const config of configs ?? []) {
    // Find missed slots across the previous day as well as today's due slots.
    // A scheduler run at e.g. 02:00 Riyadh can now recover yesterday evening.
    const candidates = recoverableDigestSlots(now, config.sends_per_day);
    const { data: checkpoints, error: slotError } = await db.from("radar_digest_runs")
      .select("slot_key,status,started_at")
      .eq("user_id", config.user_id).in("slot_key", candidates);
    if (slotError) throw new Error("Check scheduled reports before scanning: " + slotError.message);
    const checkpointsBySlot = new Map<string, { status: string; started_at: string | null }>(
      (checkpoints ?? []).map((row: { slot_key: string; status: string; started_at: string | null }) =>
        [row.slot_key, row]),
    );
    const missing = candidates.filter((slot) => !digestSlotGate(checkpointsBySlot.get(slot) ?? null, now));
    if (!missing.length) {
      // Digests are done, but today's article may still be due (or retrying).
      const article = await sendDailyArticle(config.user_id, now);
      results.push({
        status: "already-handled", discovered: 0,
        sources_ok: 0, sources_failed: 0, skipped_collection: true,
        checked_slots: candidates.length,
        article_status: article.status, article_slot: article.slot,
      });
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
    for (const slot of missing) {
      const summary = await sendDueDigest(config.user_id, slot, now);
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
    const article = await sendDailyArticle(config.user_id, now);
    results.push(
      ...digestResults.map((digest) => ({
        ...digest,
        article_status: article.status,
        article_slot: article.slot,
      })),
    );
  }
  return { contract_version: 2 as const, timestamp: now.toISOString(), owner_count: configs?.length ?? 0, results };
}
