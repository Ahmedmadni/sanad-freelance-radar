import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/**
 * Separate endpoint for Lovable Cloud's first-party managed HTTP scheduler.
 * The /api/public prefix is required by the platform, but this POST endpoint
 * is not publicly callable: every request needs the server-only cron bearer.
 * Existing GitHub Actions keep using /api/radar-cron without any change.
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore The TanStack plugin generates route path types on the first build.
export const Route = createFileRoute("/api/public/radar-cron")({
  server: {
    handlers: {
      // Staged non-publishing probe. POST remains unchanged.
      GET: async ({ request }) => {
        const rejected = await authenticateCronRequest(request);
        if (rejected) return rejected;
        if (request.method !== "GET" || new URL(request.url).searchParams.get("publisher_binding_check") !== "1") {
          return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        try {
          const { readPublisherProbe } = await import("@/lib/publisher-evidence.server");
          return Response.json(await readPublisherProbe("managed"), { headers: { "Cache-Control": "no-store", "Vary": "Authorization" } });
        } catch {
          return Response.json({ error: "Publisher evidence unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
      },
      POST: async ({ request }) => {
        const rejected = await authenticateCronRequest(request);
        if (rejected) return rejected;
        try {
          const { runBackgroundRadar } = await import("@/lib/digest.runner.server");
          const result = await runBackgroundRadar();
          return Response.json(result, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          // Keep API responses free of SQL errors and service credentials.
          console.error(
            "Managed radar schedule failed:",
            error instanceof Error ? error.message : "Unknown error",
          );
          return Response.json(
            { error: "Managed radar schedule failed; see server logs" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
