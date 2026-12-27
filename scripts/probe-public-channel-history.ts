/**
 * Read-only public-channel parser probe for an isolated verification runner.
 * It is NOT the Lovable production worker, never calls a cron route or Bot API,
 * and never reads a secret, sends a post, or accesses a database.
 * A blocked/unverified observation is evidence of the limitation, not a pass.
 */
import { readChannelReceipts } from "../src/lib/digest.history.server";
import { ChannelHistoryForbiddenError } from "../src/lib/digest.logic";

const username = "Radar_4_Jobs";
const checkedSlots = [
  "2026-12-25-evening", "2026-12-26-morning", "2026-12-26-article",
  "2026-12-26-evening", "2026-12-27-article", "2026-12-27-morning",
];
const now = new Date();
const responseStatuses: number[] = [];
// Force public-name mode; do not use the installed bot's credentials.
process.env.TELEGRAM_CHANNEL_ID = "@" + username;
const nativeFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (method !== "GET" || url.origin !== "https://t.me" ||
      url.pathname !== "/s/" + username ||
      [...url.searchParams.keys()].some((key) => key !== "before") ||
      (url.searchParams.has("before") && !/^\d+$/.test(url.searchParams.get("before") ?? ""))) {
    throw new Error("Read-only public history probe refused non-public request");
  }
  const response = await nativeFetch(input, { ...init, redirect: "error" });
  responseStatuses.push(response.status);
  return response;
}) as typeof fetch;

function summarize(receipts: ReadonlyMap<string, { messageId: number; opportunities: number }>) {
  return [...receipts].map(([slot, receipt]) => ({
    slot, message_id: receipt.messageId, opportunities: receipt.opportunities,
  }));
}
try {
  const receipts = await readChannelReceipts(checkedSlots, now);
  console.log(JSON.stringify({ probe: "public-preview-only", checked_at: now.toISOString(),
    history_status: "verified", checked_slots: checkedSlots, observed: summarize(receipts),
    http_statuses: responseStatuses, deployment_worker_verified: false }));
} catch (error) {
  console.log(JSON.stringify({ probe: "public-preview-only", checked_at: now.toISOString(),
    history_status: error instanceof ChannelHistoryForbiddenError ? "forbidden-403" : "unverified",
    checked_slots: checkedSlots,
    observed_partial: error instanceof ChannelHistoryForbiddenError ? summarize(error.observed) : [],
    http_statuses: responseStatuses, deployment_worker_verified: false }));
}
