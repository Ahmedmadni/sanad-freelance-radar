import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Route as GithubRoute } from "@/routes/api/radar-cron";
import { Route as ManagedRoute } from "@/routes/api/public/radar-cron";

const fixture = vi.hoisted(() => ({ read: vi.fn(), run: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/lib/publisher-evidence.server", () => ({
  readPublisherProbe: fixture.read,
  githubProbeSource: (request: Request) => request.headers.get("X-Sanad-Publisher") ?? "github-other",
}));
vi.mock("@/lib/digest.runner.server", () => ({ runBackgroundRadar: fixture.run }));

type Handler = (args: { request: Request }) => Promise<Response>;
const github = (GithubRoute as unknown as { server: { handlers: { GET: Handler } } }).server.handlers.GET;
const managed = (ManagedRoute as unknown as { server: { handlers: { GET: Handler } } }).server.handlers.GET;
function request(route: string, token?: string, query = "?publisher_binding_check=1", method = "GET", label?: string) {
  const headers = new Headers();
  if (token) headers.set("Authorization", "Bearer " + token);
  if (label) headers.set("X-Sanad-Publisher", label);
  return new Request("https://example.test" + route + query, { headers, method });
}

describe("non-publishing diagnostic access", () => {
  beforeEach(() => {
    vi.stubEnv("LOVABLE_CRON_SECRET", "managed-fixture");
    vi.stubEnv("LOVABLE_CRON_SECRET_PREVIOUS", "");
    vi.stubEnv("SANAD_DIGEST_CRON_SECRET", "github-fixture");
    fixture.read.mockReset().mockImplementation(async (path) => ({ path, all_publishers_independently_verified: false }));
    fixture.run.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requires independent existing cron authorizers before the probe", async () => {
    for (const [handler, path, wrong] of [
      [github, "/api/radar-cron", "managed-fixture"],
      [managed, "/api/public/radar-cron", "github-fixture"],
    ] as const) {
      expect((await handler({ request: request(path) })).status).toBe(401);
      expect((await handler({ request: request(path, wrong) })).status).toBe(401);
    }
    expect(fixture.read).not.toHaveBeenCalled();
    expect(fixture.run).not.toHaveBeenCalled();
  });

  it("accepts explicit GET only, on each path, never calls the scheduler runner", async () => {
    expect((await github({ request: request("/api/radar-cron", "github-fixture", "") })).status).toBe(404);
    expect((await managed({ request: request("/api/public/radar-cron", "managed-fixture", "", "HEAD") })).status).toBe(404);
    expect(fixture.read).not.toHaveBeenCalled();
    const primary = await github({ request: request("/api/radar-cron", "github-fixture", "?publisher_binding_check=1", "GET", "github-primary") });
    expect(primary.status).toBe(200);
    expect(primary.headers.get("cache-control")).toBe("no-store");
    expect(await primary.json()).toMatchObject({ path: "github-primary" });
    const watchdog = await github({ request: request("/api/radar-cron", "github-fixture", "?publisher_binding_check=1", "GET", "github-watchdog") });
    expect(await watchdog.json()).toMatchObject({ path: "github-watchdog" });
    const hosted = await managed({ request: request("/api/public/radar-cron", "managed-fixture") });
    expect(await hosted.json()).toMatchObject({ path: "managed" });
    expect(fixture.run).not.toHaveBeenCalled();
  });

  it("never echoes internal errors", async () => {
    fixture.read.mockRejectedValueOnce(new Error("never-disclose-secret"));
    const response = await managed({ request: request("/api/public/radar-cron", "managed-fixture") });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("never-disclose-secret");
    expect(fixture.run).not.toHaveBeenCalled();
  });

  it("owner GET uses the existing owner middleware and is not the manual recovery action", () => {
    const owner = readFileSync("src/lib/publisher-evidence.functions.ts", "utf8");
    expect(owner).toContain('createServerFn({ method: "GET" })');
    expect(owner).toContain(".middleware([requireOwner])");
    expect(owner).toContain('readPublisherProbe("owner-manual")');
    expect(owner).not.toMatch(/runBackgroundRadar|postTelegramChannel|sendMessage|collectAllSources/);
  });
});
