/**
 * What the daemon's memory is made of: its heap counted by kind of object, and a snapshot of it written to a file.
 *
 * Admin only, both. The counts hold type names and numbers and nothing a person said, but the snapshot holds every
 * string that was in memory, conversations among them, so it is written to a file in the data folder that only the
 * daemon's user can read, and the answer names the file and its size, never its content.
 */

import { heapReport, join, processMemory, writeHeapSnapshot } from "@nouride/runtime";
import { atLeast } from "@/modules/users/auth.ts";
import type { ControlApp, ControlDeps } from "../types.ts";

export function registerHeapRoutes(control: ControlApp, deps: ControlDeps): void {
  control.get("/heap", (c) => {
    if (!atLeast(c.get("principal"), "admin")) return c.json({ error: "admin only" }, 403);
    return c.json({ rssBytes: processMemory().rssBytes, ...heapReport() });
  });

  control.post("/heap/snapshot", async (c) => {
    const principal = c.get("principal");
    if (!atLeast(principal, "admin")) return c.json({ error: "admin only" }, 403);
    const written = await writeHeapSnapshot(join(deps.ctx.config.daemon.dataDir, "heap"));
    deps.audit.record({ action: "heap_snapshot", actor: principal.actor, details: { bytes: written.bytes } });
    return c.json(written);
  });
}
