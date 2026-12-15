<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture
- Opportunity data comes from public source fetchers in `feeds.functions.ts`; settings persist in browser localStorage via `useSettings` — no backend database yet.
- Saudi job-site parsers live in the browser-safe `saudi-job-sites.ts` module, with bounded detail fetches in `feeds.functions.ts`; employer intent is validated separately from skill mentions, and platform-specific country, active-status and expiry checks are tested without network requests. Unreadable buyer platforms expose browsing links and a failure status, never invented jobs or successful empty results.
- OpenSooq supports legacy JSON and public rendered employer links; its detail fallback requires matching ad identity, live status, enabled application, and structured Saudi location before accepting jobs without a published deadline, because current pages omit expiry dates.
- AI proposals and Telegram sends run in server functions (`src/lib/ai.functions.ts`) so keys never reach the browser.
- Telegram auto-alerts run client-side in `useTelegramAlerts` (mounted in AppShell) while the app is open; sent IDs live in localStorage. Moving to background alerts requires Lovable Cloud + scheduled job.
- Automatic radar delay reports run via `/api/public/radar-delay-check` (protected by `authenticateCronRequest`) on a Lovable Cloud managed HTTP schedule, using `src/lib/delay-report.logic.ts` and `public.radar_delay_alerts` to alert `@Radar_4_Jobs` at most once per slot when a scheduled Riyadh report is 2+ hours overdue.
- Every Telegram channel job message ends with the https://ahmedelmadni.com/ link, the @Radar_4_Jobs share link and Arabic hashtags (`CHANNEL_FOOTER` in `digest.logic.ts`). The digest runner also posts one rotating daily article from ahmedelmadni.com's sitemap (`daily-article.logic.ts` / `daily-article.server.ts`), claimed as slot `YYYY-MM-DD-article` in `radar_digest_runs` to prevent duplicates.
