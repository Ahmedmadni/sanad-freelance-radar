import { createServerFn } from "@tanstack/react-start";
import { requireOwner, limitOwnerAction } from "./owner-auth";

/** The owner can inspect the worker binding without calling the recovery action. */
export const readOwnerPublisherBinding = createServerFn({ method: "GET" })
  .middleware([requireOwner])
  .inputValidator((_input: Record<string, never>) => ({}))
  .handler(async ({ context }) => {
    limitOwnerAction(context.userId, "publisher-binding-read-only", 4, 60_000);
    const { readPublisherProbe } = await import("./publisher-evidence.server");
    return readPublisherProbe("owner-manual");
  });
