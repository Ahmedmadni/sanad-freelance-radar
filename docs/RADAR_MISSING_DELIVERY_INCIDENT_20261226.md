# Sanad — missing evening 25 Dec and morning 26 Dec

Read-only incident investigation, 26 December 2026 Riyadh. Main and the
connected published Lovable project point to
[`a031c55ff254b9258aab6de8ad6d6074bcaaf1f8`](https://github.com/Ahmedmadni/sanad-freelance-radar/commit/a031c55ff254b9258aab6de8ad6d6074bcaaf1f8).
This proposed change is stacked on Draft [#22](https://github.com/Ahmedmadni/sanad-freelance-radar/pull/22),
`344ef893f05b9f43a66058854e286ef9b27080a6`. It does not change production data,
invoke a scheduled/recovery endpoint, send a test message, replay, merge, or deploy.

## Verified read-only evidence

Muse independently reports that the visible channel still ends at
[153](https://t.me/Radar_4_Jobs/153), 25 Dec 12:19 Riyadh. The development/browser
GET of the public channel and messages 151–153 returned HTTP 403; the deployed
worker's public history access and raw Telegram acknowledgements are **not**
verified. The Lovable editor in the cloud browser required account access.
The connected Lovable database was verified enabled, and only aggregate SELECT
queries against its schema and relevant checkpoints were executed.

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
skipped sent slots. That gap is proven with synthetic API responses; the
specific historical underlying cause (wrong destination, incomplete or incorrect
acknowledgement, later removal, different publisher, etc.) cannot be determined
without the original response and deployed environment. Do not alter those
terminal rows or reset opportunity notifications to guess or replay.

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
- Do not resend/recover 25 evening, 26 morning or the 26 article from this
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
