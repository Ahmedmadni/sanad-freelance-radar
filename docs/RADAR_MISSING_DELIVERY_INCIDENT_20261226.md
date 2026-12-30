# Sanad — corrected delivery evidence (25–27 Dec 2026)

Read-only investigation on 26 December, corrected 27 December 2026 Riyadh.
The previous assumption of missing channel posts is **withdrawn**. It was an
observation limitation, not a proven delivery failure. Main and Lovable project
metadata (published=true, latest commit) point to
[`a031c55ff254b9258aab6de8ad6d6074bcaaf1f8`](https://github.com/Ahmedmadni/sanad-freelance-radar/commit/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8);
project metadata alone does not attest the deployed process's exact source.
This Draft [#23](https://github.com/Ahmedmadni/sanad-freelance-radar/pull/23) is
stacked on Draft [#22](https://github.com/Ahmedmadni/sanad-freelance-radar/pull/22),
`344ef893f05b9f43a66058854e286ef9b27080a6`. No replay, test post, scheduler
dispatch, migration, production database write, merge, or deploy is authorized.

## Corrected channel evidence — 27 December 12:20 Riyadh

Ahmed relayed Muse's signed-in Telegram Web **read-only** channel inspection of
[@Radar_4_Jobs](https://t.me/Radar_4_Jobs) after [message
153](https://t.me/Radar_4_Jobs/153). These six posts were actually observed, not
missing. Muse observed four genuine opportunities once on 26 evening and one
genuine opportunity once on 27 morning; no duplicate and no zero report in those
two slots. Exact live message IDs or raw HTML were not supplied with Muse’s
initial correction; the independent public parser proof below subsequently
identified the actual IDs 154–159.

Independent Lovable database SELECT (27 Dec, read-only) matched all **6/6**
reported slots with exactly one terminal row and one message each:

| Slot | Muse signed-in channel observation (Riyadh) | DB status | Opportunities | Messages | DB completion (Riyadh) |
|---|---|---|---:|---:|---|
| 25 evening | 20:52, 1 opportunity | sent | 1 | 1 | 25 Dec 20:52:05 |
| 26 morning | 08:40, 0 opportunities (legacy zero) | sent | 0 | 1 | 26 Dec 08:40:11 |
| 26 article | 09:40, article | sent | 0 | 1 | 26 Dec 09:40:10 |
| 26 evening | 23:43, 4 genuine opportunities once | sent | 4 | 1 | 26 Dec 23:43:39 |
| 27 article | 08:40, article | sent | 0 | 1 | 27 Dec 08:40:10 |
| 27 morning | 10:25, 1 genuine opportunity once | sent | 1 | 1 | 27 Dec 10:25:16 |

**Independent live public parser confirmation, 27 Dec 12:41:31 Riyadh:**
the PR-only [Scheduled digest verification job](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52089537591/job/161064805704)
on commit [1787598eba55ac946f4fbdf061684fdfaf979373](https://github.com/Ahmedmadni/sanad-freelance-radar/commit/1787598eba55ac946f4fbdf061684fdfaf979373)
ran the real parser against the public preview via GET only. One HTTP 200,
`history_status=verified`; six of six slots recognized with the following actual
public message IDs and counts. This is independent confirmation of Muse and
the legacy ledger, from GitHub Actions egress **not** Lovable deployment egress.

| Slot | Actual message | Opportunities parsed |
|---|---|---:|
| 25 evening | [154](https://t.me/Radar_4_Jobs/154) | 1 |
| 26 morning | [155](https://t.me/Radar_4_Jobs/155) | 0 |
| 26 article | [156](https://t.me/Radar_4_Jobs/156) | 0 (article) |
| 26 evening | [157](https://t.me/Radar_4_Jobs/157) | 4 |
| 27 article | [158](https://t.me/Radar_4_Jobs/158) | 0 (article) |
| 27 morning | [159](https://t.me/Radar_4_Jobs/159) | 1 |

The same job passed all 240 tests and the real disposable PostgreSQL
concurrency/future cutover/receipt/legacy publisher guard. The public probe
explicitly reported `deployment_worker_verified=false`; no production
credentials, database, cron invocation or Telegram POST were used. The parser
selects an observed receipt per slot; the claim of no duplicate in the two
slots is Muse's signed-in inspection plus the single legacy DB rows, not an
exhaustive absence proof from the parser alone.

Existing already-completed GitHub logs (no rerun) corroborate that
[digest #277](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52005990908/job/160796980414)
reported sent 26-evening at 23:43:39 Riyadh (39 discovered, 8 sources OK, 5
failed), [watchdog #200](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52007249854/job/160800998721)
at 23:54:27 reported already-handled/skipped collection;
[digest #281](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52074807559/job/161017612833)
reported sent 27-morning at 10:25:17 (36 discovered, 9 OK, 4 failed), and
[watchdog #202](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52086061266/job/161053679502)
at 12:10:33 reported already-handled/skipped collection. All four used main,
contract v1, owner_count=1. The completion times match the connected legacy
ledger; the logs alone have no Telegram message receipt IDs. Do not infer
external-publisher exclusivity from either logs or the matching rows.

A fresh GET of the public preview from the isolated computer at 12:35 Riyadh
returned **HTTP 403**. The exact draft parser probe at 12:39:04 Riyadh also
returned typed forbidden-403, HTTP status [403], and no observed partial
receipts: this means unknown history, not that the posts were absent.
The absent public preview was not absent Telegram posts.
Public-history access from the deployed worker remains unverified. The older
evidence below is retained for audit, not a claim of missing delivery.

## Historical 26 December DB and scheduler evidence

One enabled owner preference, configured for two digests per day. UTC data
converted to Riyadh below; no owner identity, message contents or credentials
are included.

| Slot | DB status | Opportunities | Messages | Local completion |
|---|---|---:|---:|---|
| 25 morning | sent | 5 | 1 | 12:18:59 |
| 25 article | sent | 0 | 1 | 12:19:03 |
| 25 evening | sent | 1 | 1 | 20:52:05 |
| 26 morning | sent | 0 | 1 | 08:40:11 |
| 26 article | sent | 0 | 1 | 09:40:10 |

All five rows have null error. A separate aggregate of opportunity records
shows one row marked notified during 25 evening, zero during 26 morning,
and zero pending at observation. No delay-alert rows for those dates.
The historical schema contains no Telegram chat ID/message ID receipts.
Neither a DB count nor a successful run is independent evidence of public delivery.

Scheduler response evidence: all 13 main jobs below passed, with legacy
contract v1, owner_count=1, and no opportunity/message receipt fields.
Twelve returned already-handled, skipped collection, discovered=0,
sources_ok=0; only digest #269 returned sent.

| Source | Riyadh response time | Status | Slot |
|---|---|---|---|
| [digest #266](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51773250741/job/160055448720) | 25 13:50 | already-handled | null, 3 checked |
| [digest #267](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51781645316/job/160082255970) | 25 15:00 | already-handled | null, 3 checked |
| [watchdog #193](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51783555747/job/160088345249) | 25 15:16 | already-handled | null, 3 checked |
| [watchdog #194](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51786455779/job/160097605201) | 25 15:39 | already-handled | null, 3 checked |
| [digest #268](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51792852173/job/160118023072) | 25 16:32 | already-handled | null, 3 checked |
| [digest #269](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51824792906/job/160219761954) | 25 20:52 | sent, discovered 47, sources OK 8, failed 5 | 2026-12-25-evening |
| [digest #270](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51853512489/job/160311636475) | 26 00:53 | already-handled | null, 2 checked |
| [watchdog #195](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51853891633/job/160312866769) | 26 00:57 | already-handled | null, 2 checked |
| [watchdog #196](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51855461573/job/160317934965) | 26 01:10 | already-handled | null, 2 checked |
| [digest #271](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51859319299/job/160330335016) | 26 01:44 | already-handled | null, 2 checked |
| [digest #272](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51864285315/job/160346251345) | 26 02:28 | already-handled | null, 2 checked |
| [digest #273](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51915329827/job/160509776944) | 26 10:26 | already-handled | null, 3 checked |
| [watchdog #197](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/51924445694/job/160539083765) | 26 11:53 | already-handled | null, 3 checked |

The morning DB checkpoint predates #273. Its creating runtime is not proved
from the available records; the timestamp is consistent with another scheduler,
not proof of one. The immediate verified reason subsequent runs did not attempt
the two reports is the terminal sent checkpoints. The old
[sender](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/lib/telegram-channel.server.ts#L11-L33)
returned on HTTP success and body.ok alone, with any syntactically valid
configured channel. The
[runner](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/lib/digest.runner.server.ts#L124-L143)
then counted the message and marked opportunities notified, without persisting
the actual Telegram message ID or validating the channel. The
[preflight](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/lib/digest.runner.server.ts#L224-L242)
skipped sent slots. That gap is proven with synthetic API responses and is
a prospective receipt-integrity issue, **not the cause of missing
delivery**: Muse's corrected channel observation and the six matching terminal
rows establish that those reported posts were delivered. The historical raw
Bot API responses and message IDs remain unavailable, so no specific incorrect
acknowledgement is asserted. Do not alter terminal rows or reset opportunity
notifications to guess or replay.

## Fix and alternative to the public HTML 403

1. Telegram's [Bot API](https://core.telegram.org/bots/api#sendmessage) returns a
   Message on successful send. Read-only [getChat](https://core.telegram.org/bots/api#getchat)
   confirms the configured numeric channel is the canonical @Radar_4_Jobs;
   direct sending uses the verified numeric ID and requires matching channel ID,
   valid message ID and date. Persist receipt IDs and channel ID before marking
   opportunities notified, then mark sent. An unknown/wrong receipt remains
   uncertain under #22's durable intent; do not retry. A read-only destination
   check failing before dispatch does not pretend an attempt was made.
2. Historical sent rows are intentionally terminal for deduplication, but
   reported as unverified if no observed/message receipt exists. The response
   and scheduler validator require actual receipt IDs for newly reported sent
   digests and articles; no-opportunities retains zero messages. No historical
   status or published data is rewritten.
3. Authenticated GET `/api/radar-cron?history_check=1` is a read-only diagnostic
   of the **deployed worker**: schema and canonical channel check, public
   history parser and observed message IDs, or explicit forbidden-403/unverified.
   It never scans jobs, claims slots, writes rows or posts. It is new draft
   code, not an assertion that the present deployed worker has passed.
4. If the public preview returns **HTTP 403 only**, a verified, future natural
   slot can use the shared DB claim as the authoritative dispatch ledger. The
   operator-only cutover row binds the expected numeric channel and a future
   08:00 or 20:00 Riyadh start, with database-enforced confirmation time and
   explicit all-publishers-shared-claim attestation. It is absent by default.
   Old same-DB publishers are blocked at claim for cutover slots; uncertain
   or terminal claims remain blocked. Past, not-yet-due and pre-cutover slots
   cannot use the alternative and are reported withheld; they cannot block
   today's eligible fresh slot. Unknown parser/stale/coverage failures are
   **not** treated as 403. A receipt already parsed from a verified page is
   retained even if later pagination is forbidden; it can never turn into
   absence or authorize a duplicate. No unconditional fail-open; a separate writer
   bypassing the shared DB is not made safe by this fallback.

## Deployment reader and shared-claim verification — current state

- **Production diagnostic cannot safely run now.** The exact main source
  [radar-cron route](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/routes/api/radar-cron.ts)
  has POST only; `history_check=1` read-only GET exists only in Draft #23.
  The connected Lovable DB is enabled (Supabase). Read-only
  `information_schema.columns` confirms `radar_digest_runs` is still the
  legacy shape: no dispatch_started, observed_message_id, delivery_guard_version,
  telegram_chat_id or telegram_message_ids; neither radar_channel_slot_locks nor
  radar_channel_delivery_cutover exists. Therefore the migrated shared claim
  ledger is **not active in the connected production DB**, and no production
  GET parser or getChat identity attestation can be claimed. No POST, header
  trick, production credential, scheduler or production change was attempted.
- A public-preview-only probe in the existing PR verification workflow runs
  the exact `readChannelReceipts` parser from the candidate, but permits only
  GET https://t.me/s/Radar_4_Jobs with optional numeric pagination, no redirects,
  Bot API or database. It records HTTP status and observed public message IDs
  if accessible; 403/unverified is explicitly **not** deployed verification.
  This is a separate isolated GitHub Actions environment, not a Lovable worker.
  As recorded above, that runner returned HTTP 200 and actual IDs 154–159
  (6/6). The actual local 403 and the synthetic fixtures use the exact parser and
  verify the six Muse-reported slot/date/count shapes, preserving positive
  observations when subsequent pagination returns 403. Fixture IDs 901–906
  are synthetic, not live IDs.
- **Publisher inventory from reviewed code:** both GitHub background/watchdog
  workflows POST the same configured `SANAD_DIGEST_URL` suffix
  /api/radar-cron; current main and #23 route through runBackgroundRadar.
  Lovable managed /api/public/radar-cron and the owner-only runDueDigestNow
  also use runBackgroundRadar and its single supabaseAdmin DB client. This
  establishes a common code path for these repository-defined digest writers
  only, conditional on the same actual deployment/database. The logs above
  establish the existing GitHub writer and watchdog saw the same legacy
  checkpoints on the two observed slots, but cannot attest every publisher.
- **Exclusions:** owner-only sendTelegramChannelTest explicitly posts a fixed
  connection-test message outside digest claims; it must not be invoked
  during cutover (or this audit). sendTelegramTest uses TELEGRAM_CHAT_ID
  independently and can send arbitrary alert text; whether that configured
  chat is private and different from @Radar_4_Jobs is not proved. Neither
  managed schedule runtime/URL binding, other bot/channel administrators,
  external scripts, alternate deployments, nor exclusive ownership of the
  canonical channel have been verified. No credentials were read.
- Conclusion: **all publishers sharing the migrated claim ledger is not
  confirmed**, and is false as an assertion about the currently connected
  schema, which has no migrated lock/cutover table. Muse must establish
  exclusivity for all digest/article writers and confirm personal alert
  destination and absence of bypassing writers before any explicit attestation.
  Do not set all_publishers_share_claim=true on this evidence alone.

## Specific proposed cutoff, not activated

If public history remains 403, propose **28 Dec 2026 08:00 Asia/Riyadh
(2026-12-28T05:00:00Z)**, the next full-day natural slot, strictly after the
current review. This is a proposal, not an SQL instruction to execute now. It
is conditional on Muse approving #22/#23, reviewing and applying migration via
the authorized owner procedure, proving canonical numeric destination with
read-only getChat, confirming *every* publisher uses the migrated claim on the
same DB and any direct/manual and external publishers are excluded, and verifying
the deployed authenticated GET diagnostic. If any condition is missing before
that time, choose a strictly future 08:00 or 20:00 natural slot at the actual
approval time; never backdate and never create a cutover row from this audit.
The historical six delivered slots plus any other past slots stay terminal or
withheld, not eligible to replay. No-opportunities produces zero posts, and
unknown/partial sends remain blocked. Test-only runner regression uses a
hypothetical approval and a synthetic numeric chat ID for 28 Dec morning:
before cutoff no POST/collect; 403 after cutoff permits one fresh digest and its
normal single daily article; a subsequent watchdog call sends nothing. Prior
27 evening is withheld, confirmed 27 morning remains terminal. This
demonstrates the alternative under the required preconditions, not live
production readiness.

## Rollout still requires Muse/Ahmed

- Review #22 plus this stacked draft as a single ordered stack; do not deploy the
  #22-only intermediate while its preview history is unverified. Verify all
  managed/GitHub/manual publishers and any other account or runtime use the
  same database and canonical channel. No publication outside the claim.
- Through the approved owner-operated migration/deployment procedure, check
  the authenticated GET diagnostic from the deployed environment. If history
  passes, normal reconciliation works. If it returns 403 and the owner
  approves the shared-DB alternative, create the explicit cutover record
  **only after verifying publisher exclusivity and channel identity** and
  choose a future natural slot. Migration itself creates no cutover row.
  The row can be revoked by the operator; never enable it by default.
- Do not resend/recover any of the six confirmed delivered reports or articles from this
  incident. Observe the next naturally due slot only. Match its verified
  message ID to the public channel and confirm watchdog does not publish
  another report. If Telegram itself is unavailable or any ack is uncertain,
  keep withheld and verify independently; acceptance is not indefinite
  public visibility. No test-post.

## Automated evidence

Synthetic cases reject HTTP-OK without receipt, wrong chat and wrong configured
username, preserve verified message IDs, block ambiguous/legacy/cross-owner
replay, retain all-source outage and zero-opportunity policy, reproduce 151/192,
allow a future approved fresh slot on 403 without replaying older slots, and
verify the authenticated diagnostic cannot dispatch. PostgreSQL migration
tests use disposable DB only and verify concurrent claims and cutoff/receipt
constraints. No live Telegram API invocation or production DB mutation occurred.


## 28 December recurrence (read-only incident observation; supersedes proposed 28 Dec cutoff)

**No merge, deployment, replay, manual run, test post or production database change.** The 28 Dec 08:00 Riyadh conditional cutoff passed without activation and must not be backdated. Muse review remains blocked until all rollout gates are independently proved. The prior #23 head 9b87394 had 240 tests and 3 successful checks. A prior report of 242 tests did not correspond to a commit reachable from the PR; no copy of that prior local patch was recoverable in the accessible workspace. This patch is a new actual implementation; its tests/checks must be verified on its own exact head.

### Incident at 12:20 Riyadh (user-reported channel receipts, SELECT-only scheduler/ledger evidence)

| Message | Riyadh time / UTC | Publisher evidence |
|---|---|---|
| [160](https://t.me/Radar_4_Jobs/160) | 00:20 / Dec 27 21:20Z | [GitHub digest #285](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52173141908/job/161332735859) logged sent at 21:20:17Z; production ledger stored 4 opportunities/1 message, 21:20:15.769941Z to 21:20:16.928Z. |
| [161](https://t.me/Radar_4_Jobs/161) | 08:10 / 05:10Z | Managed cron jobid 2, runid 157 and pg_net HTTP id 157. SQL scheduler success, HTTP timed_out=true/status null at 05:10:06.417161Z. Both Haraj opportunities first_seen 05:10:11.291336Z. No surviving durable receipt identifying this message; high-confidence correlation, not a directly recorded Telegram acknowledgement. |
| [162](https://t.me/Radar_4_Jobs/162) | 08:40 / 05:40Z | Managed runid/HTTP 158 HTTP 200, unversioned already-handled/skipped/checked_slots3 and article sent; article checkpoint 05:40:08.186954Z to 05:40:10.532Z, 1 message. |
| [163](https://t.me/Radar_4_Jobs/163) | 09:40 / 06:40Z | Managed runid/HTTP 160 HTTP 200; body unversioned, timestamp 06:40:06.750Z, slot 2026-12-28-morning, sent, discovered 6, 7 sources OK/6 failed, article already-handled. Only surviving morning checkpoint start 06:40:06.750Z, finish 06:40:11.175Z, 2 opportunities/1 message; both Haraj notified_at 06:40:11.118Z. |

Managed job 2 `sanad-managed-digest` was active, schedule `10,40 5,6,17,18 * * *` UTC, endpoint `/api/public/radar-cron` in the [connected Lovable project](https://lovable.dev/projects/761dd62a-49b8-4078-b945-455b38dc71fc). SQL success is not HTTP success: runid/HTTP 159 at 06:10Z also timed out (HTTP status null at 06:10:06.264695Z). [Latest scheduled GitHub digest #288](https://github.com/Ahmedmadni/sanad-freelance-radar/actions/runs/52213323742/job/161462080923) ended 02:58:44Z, before both duplicate morning publications; none of the reported GitHub digest #282–288/watchdog #203–206 ran in these two time windows. No zero-opportunity report was observed in this recurrence.

### Why the legacy claim did not prevent the repeat

The actual production schema has only the owner+slot checkpoint uniqueness, no new channel-wide slot lock / durable dispatch intent / verified receipt / cutover identity. The first post's two opportunities were not marked notified until the later attempt; the initial 08:10 publication left no surviving durable terminal receipt. Unconfirmed failure/timeout can be retried when the active lease expires, because [legacy main claim logic](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/lib/digest.logic.ts#L61-L70) expires sending after 30 minutes, [claim/recovery updates state](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/lib/digest.runner.server.ts#L74-L103), and [legacy delivery](https://github.com/Ahmedmadni/sanad-freelance-radar/blob/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8/src/lib/digest.runner.server.ts#L112-L149) posts before saving notified status/checkpoint, without an independently verified receipt. The 08:40 response happened just before the initial claim would age 30 minutes. The exact line that failed and the intervening row transitions cannot be reconstructed; a timeout does not prove a server stopped, nor does it prove Telegram accepted a particular message.

Both managed #158/#160 response bodies had no `contract_version`, `opportunities` or `telegram_messages`, consistent with GitHub #285/#288 v1 normalization despite main source emitting v2 and Lovable metadata on a031c55. This is affirmative evidence of remote legacy/unversioned behavior. Timing and row agreement support one legacy operational store, not proof that every publisher has the same actual runtime/database binding. Independent current public preview access was unavailable; IDs 160–163 above are user observations correlated with read-only DB and scheduler evidence. The PR's public GET-only probe now audits all recognized primary headers (including duplicates) for these slots; even successful CI parser access is not production-worker proof.

### Draft fix and gates

- Fence every state update by owner, slot, status and exact acquired started_at; a reclaimed stale worker cannot post or mark the replacement failed. The new SQL dispatch boundary acquires the same channel-slot lock and rejects a superseded cross-owner worker before it posts.
- Persist dispatch intent before any external post; capture actual numeric-channel ack and message IDs before marking opportunities notified; durable-ack-loss regression models 08:10 accepted, 08:40 one article, 09:40 no repost (both opportunities still pending), without making a claim of forensic reconstruction. Historical receipts remain terminal/unknown; retain earliest primary header for replay prevention and separately audit duplicate headers (continuations are separate, not duplicates).
- A database-generated immutable ledger identity and authenticated read-only publisher probe provide comparable evidence. GitHub primary/watchdog use source correlation headers and run IDs; managed/manual use static server-side path. GET publisher_check=1 on both authenticated scheduler routes and owner-only readDigestDeliveryEvidence obtain the actual worker's ledger identity, locks, checkpoint receipt/dispatch evidence, canonical channel and exact public parser observation; each endpoint separately reports universal verification=false. Do not treat caller labels as authenticated publisher identity or one worker response as universal proof.
- Review and verify this draft in disposable tests first. Require independently matched ledger identity and canonical destination from primary, watchdog, managed and owner-manual paths, actual deployed exact build, exact parser read status (if 403, explicit alternative approval required), and audit any additional direct alert/test/external publishers before attesting all publishers share the claim. Production legacy runtime has not been upgraded, so this proof is currently impossible. Do not activate a cutoff or run delivery to obtain evidence.
- New **conditional proposal: 29 Dec 2026 20:00 Asia/Riyadh = 17:00Z**, only if both drafts, migration, all publisher proof, canonical numeric channel and parser evidence are approved before the slot. If not, omit activation entirely and choose a later natural strictly future slot. Test-only simulated confirmation at 15:00Z permits just the evening, never 28 Dec or 29 Dec morning/articles. No production cutover row is written by this patch or migration.

