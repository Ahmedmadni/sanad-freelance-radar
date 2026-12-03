import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/**
 * Managed HTTP schedule endpoint that monitors overdue Sanad radar slots and
 * sends a single automatic delay report to the configured Telegram channel
 * (@Radar_4_Jobs) whenever a scheduled run is delayed by 2+ hours.
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore The TanStack plugin generates route path types on the first build.
export const Route = createFileRoute("/api/public/radar-delay-check")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rejected = await authenticateCronRequest(request);
        if (rejected) return rejected;

        const rawBody = await request.text();
        if (rawBody.trim().length > 0) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(rawBody);
          } catch {
            return Response.json(
              { error: "Invalid JSON payload" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return Response.json(
              { error: "Expected JSON object payload" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }
        }

        try {
          const { runRadarDelayCheck } = await import("@/lib/delay-report.runner.server");
          const result = await runRadarDelayCheck();
          return Response.json(result, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          // Keep responses free of SQL details, URLs, and service credentials.
          console.error(
            "Radar delay check failed:",
            error instanceof Error ? error.message : "Unknown error",
          );
          return Response.json(
            { error: "Radar delay check failed; see server logs" },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});