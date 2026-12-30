// Disposable CI database only: never point this test at the deployed project.
import postgres from "postgres";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const sql = postgres("postgres://sanad_test:sanad_test@127.0.0.1:5432/sanad_test", { max: 3 });
const A = "00000000-0000-0000-0000-000000000001";
const B = "00000000-0000-0000-0000-000000000002";
const migration = readFileSync("supabase/migrations/20261109070000_radar_daily_digest.sql", "utf8");
const guard = readFileSync("supabase/migrations/20261225093000_channel_slot_guard.sql", "utf8");
const receiptMigration = readFileSync("supabase/migrations/20261226100000_channel_delivery_receipts.sql", "utf8");
const fenceMigration = readFileSync("supabase/migrations/20261228100000_channel_dispatch_fence.sql", "utf8");
try {
  await sql.unsafe(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, email_confirmed_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    INSERT INTO auth.users VALUES ('${A}', now()), ('${B}', now());
  `);
  await sql.unsafe(migration);
  // Historical duplicate records are preserved, not deleted or rewritten.
  await sql`INSERT INTO public.radar_digest_runs(user_id,slot_key,status,message_count,opportunity_count)
    VALUES (${A},'history','sent',1,5), (${B},'history','sent',1,5), (${A},'previous-owner','sent',1,5)`;
  await sql.unsafe(guard);
  await sql.unsafe(receiptMigration);
  await sql.unsafe(fenceMigration);
  const [binding] = await sql`SELECT ledger_id::text FROM public.radar_channel_ledger_identity WHERE singleton`;
  assert.match(binding.ledger_id, /^[0-9a-f-]{36}$/);
  await assert.rejects(sql.begin(async tx => {
    await tx`SET LOCAL ROLE service_role`;
    await tx`UPDATE public.radar_channel_ledger_identity SET ledger_id=gen_random_uuid()`;
  }), err => err.code === "42501");
  assert.equal((await sql`SELECT count(*)::int AS n FROM public.radar_channel_delivery_cutover`)[0].n, 0);
  assert.equal((await sql`SELECT count(*)::int AS n FROM public.radar_digest_runs WHERE slot_key='history'`)[0].n, 2);
  const claim = (client, user, slot) => client`INSERT INTO public.radar_digest_runs(user_id,slot_key,status) VALUES (${user},${slot},'sending')`;
  await assert.rejects(claim(sql, B, "previous-owner"), (err) => err.code === "23505");
  // Actual simultaneous connections: first transaction holds the slot lock;
  // second claim must lose after it sees the committed first claim.
  let announce;
  const inserted = new Promise((resolve) => { announce = resolve; });
  const first = sql.begin(async (tx) => {
    await claim(tx, A, "parallel");
    announce();
    await tx`SELECT pg_sleep(0.4)`;
  });
  await inserted;
  const second = assert.rejects(claim(sql, B, "parallel"), (err) => err.code === "23505");
  await Promise.all([first, second]);
  assert.equal((await sql`SELECT count(*)::int AS n FROM public.radar_digest_runs WHERE slot_key='parallel'`)[0].n, 1);
  // Ambiguous acknowledgement must not be reclaimed after a timeout.
  await sql`UPDATE public.radar_digest_runs SET dispatch_started=true WHERE slot_key='parallel'`;
  await sql`UPDATE public.radar_digest_runs SET status='failed' WHERE slot_key='parallel'`;
  await assert.rejects(claim(sql, B, "parallel"), (err) => err.code === "23505");
  await assert.rejects(sql`UPDATE public.radar_digest_runs SET status='sending',started_at=now() WHERE slot_key='parallel'`,
    (err) => err.code === "23505");
  // Old terminal records and newly reconciled/empty records block another owner.
  for (const status of ["observed", "empty"]) {
    const slot = "terminal-" + status;
    await claim(sql, A, slot);
    await sql`UPDATE public.radar_digest_runs SET status=${status} WHERE slot_key=${slot}`;
    await assert.rejects(claim(sql, B, slot), (err) => err.code === "23505");
  }
  // A failed attempt which never dispatched remains recoverable.
  await claim(sql, A, "failed-before-dispatch");
  await sql`UPDATE public.radar_digest_runs SET status='failed' WHERE slot_key='failed-before-dispatch'`;
  await claim(sql, B, "failed-before-dispatch");
  assert.equal((await sql`SELECT count(*)::int AS n FROM public.radar_digest_runs WHERE slot_key='failed-before-dispatch' AND status='sending'`)[0].n, 1);
  await assert.rejects(sql.begin(async (tx) => {
    await tx`SET LOCAL ROLE authenticated`;
    await tx`SELECT * FROM public.radar_channel_slot_locks`;
  }), (err) => err.code === "42501");

  // A long-running publisher whose claim expired before external dispatch
  // cannot resume after a different owner has obtained the same slot.
  const expiredSlot = "expired-dispatch";
  await sql`INSERT INTO public.radar_digest_runs(user_id,slot_key,status,started_at)
    VALUES (${A},${expiredSlot},'sending',clock_timestamp()-interval '90 minutes')`;
  await claim(sql, B, expiredSlot);
  await assert.rejects(sql`UPDATE public.radar_digest_runs SET dispatch_started=true
    WHERE user_id=${A} AND slot_key=${expiredSlot}`, err => err.code === "23505");
  await sql`UPDATE public.radar_digest_runs SET dispatch_started=true WHERE user_id=${B} AND slot_key=${expiredSlot}`;
  await assert.rejects(sql`UPDATE public.radar_digest_runs SET status='sending',started_at=now()
    WHERE user_id=${A} AND slot_key=${expiredSlot}`, err => err.code === "23505");
  assert.equal((await sql`SELECT count(*)::int AS n FROM public.radar_digest_runs WHERE slot_key=${expiredSlot} AND dispatch_started`)[0].n, 1);
  // Future-slot cutover is operator-only and cannot be backdated.
  await assert.rejects(sql`INSERT INTO public.radar_channel_delivery_cutover(channel_chat_id,starts_at,confirmed_at,all_publishers_share_claim)
    VALUES ('-1001234567890',now()-interval '1 day',now()-interval '2 days',true)`, err => err.code === "23514");
  const [future] = await sql`SELECT (((clock_timestamp() AT TIME ZONE 'Asia/Riyadh')::date + 1) + time '08:00')
      AT TIME ZONE 'Asia/Riyadh' AS start_at,
    to_char((clock_timestamp() AT TIME ZONE 'Asia/Riyadh')::date + 1,'YYYY-MM-DD') AS day`;
  await sql`INSERT INTO public.radar_channel_delivery_cutover(channel_chat_id,starts_at,all_publishers_share_claim)
    VALUES ('-1001234567890',${future.start_at},true)`;
  const fresh = future.day + "-morning";
  const freshEvening = future.day + "-evening";
  const claimVerified = (client, user, slot) => client`INSERT INTO public.radar_digest_runs(user_id,slot_key,status,delivery_guard_version)
    VALUES (${user},${slot},'sending',1)`;
  // Old same-DB code is rejected before dispatch, not only at terminal update.
  await assert.rejects(claim(sql, A, fresh), err => err.code === "23514");
  await claimVerified(sql, A, fresh);
  await assert.rejects(sql`UPDATE public.radar_digest_runs SET status='sent',message_count=1 WHERE slot_key=${fresh}`,
    err => err.code === "23514");
  await assert.rejects(sql`UPDATE public.radar_digest_runs SET status='sent',message_count=1,telegram_chat_id='-1009999999999',telegram_message_ids=ARRAY[701::bigint] WHERE slot_key=${fresh}`,
    err => err.code === "23514");
  await assert.rejects(sql`UPDATE public.radar_digest_runs SET status='sent',message_count=2,telegram_chat_id='-1001234567890',telegram_message_ids=ARRAY[701::bigint,701::bigint] WHERE slot_key=${fresh}`,
    err => err.code === "23514");
  await sql`UPDATE public.radar_digest_runs SET status='sent',message_count=1,telegram_chat_id='-1001234567890',telegram_message_ids=ARRAY[701::bigint] WHERE slot_key=${fresh}`;
  await assert.rejects(claimVerified(sql, B, fresh), err => err.code === "23505");
  let readyFresh;
  const insertedFresh = new Promise(resolve => { readyFresh = resolve; });
  const freshFirst = sql.begin(async (tx) => {
    await claimVerified(tx, A, freshEvening);
    readyFresh();
    await tx`SELECT pg_sleep(0.4)`;
  });
  await insertedFresh;
  await Promise.all([freshFirst, assert.rejects(claimVerified(sql,B,freshEvening), err => err.code === "23505")]);
  await sql`UPDATE public.radar_digest_runs SET dispatch_started=true WHERE slot_key=${freshEvening}`;
  await sql`UPDATE public.radar_digest_runs SET status='failed' WHERE slot_key=${freshEvening}`;
  await assert.rejects(claimVerified(sql,B,freshEvening), err => err.code === "23505");
  await assert.rejects(sql.begin(async (tx) => {
    await tx`SET LOCAL ROLE authenticated`;
    await tx`SELECT * FROM public.radar_channel_delivery_cutover`;
  }), err => err.code === "42501");
  assert.equal((await sql`SELECT count(*)::int AS n FROM public.radar_digest_runs WHERE slot_key='history' AND cardinality(telegram_message_ids)=0`)[0].n, 2);
  console.log("Channel slot migration: legacy rows preserved, concurrent claims and uncertain dispatch excluded, future cutover and verified receipts enforced, legacy publisher blocked at claim, expired-worker dispatch fence, immutable ledger identity, RLS passed");
} finally {
  await sql.end();
}
