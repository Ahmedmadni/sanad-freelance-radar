// Disposable CI database only: never point this test at the deployed project.
import postgres from "postgres";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const sql = postgres("postgres://sanad_test:sanad_test@127.0.0.1:5432/sanad_test", { max: 3 });
const A = "00000000-0000-0000-0000-000000000001";
const B = "00000000-0000-0000-0000-000000000002";
const migration = readFileSync("supabase/migrations/20261109070000_radar_daily_digest.sql", "utf8");
const guard = readFileSync("supabase/migrations/20261225093000_channel_slot_guard.sql", "utf8");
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
  await sql`UPDATE public.radar_digest_runs SET status='failed',dispatch_started=true WHERE slot_key='parallel'`;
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
  console.log("Channel slot migration: legacy rows, cross-owner exclusion, simultaneous claims, uncertain dispatch, terminal empty/observed, safe retry, RLS passed");
} finally {
  await sql.end();
}
