/**
 * The machine's groups an agent's user is in beside Nouride's own, from `nouride agent machine-group add|rm|list`:
 * listed for anyone signed in, given and taken away by an admin (`setup/machine-groups.ts`). An agent that runs the
 * command through its `nouride` tool has an admin asked first, at every level (`machine-group` on the fixed list).
 *
 * Registered before `agents.ts`: `POST /agents/:id/:action` would otherwise take `POST /agents/:id/machine-groups`.
 */

import type { AgentMachineGroups, MachineGroupChanged } from "@nouride/wire";
import { atLeast } from "@/modules/users/auth.ts";
import type { MachineGroupRefusal } from "@/modules/setup/machine-groups.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { jsonBody } from "../payloads.ts";
import { CHANGED_MEANWHILE, NOT_CHANGED, NOT_RUNNING } from "../plain.ts";

const UNAVAILABLE = { error: "an agent's groups are not available on this daemon", plain: NOT_RUNNING };

/** A refusal's status: the domain's own sentence is the reply's `error`, which the command line prints. */
const STATUS: Record<MachineGroupRefusal, 400 | 404 | 409> = { agent: 404, name: 400, host: 409, old: 409, refused: 400, already: 409, unknown: 404, conflict: 409, unsaved: 400 };

/** A refusal in a page's words, by what it was: the group's name is its only value. */
function plainOf(refused: MachineGroupRefusal, group: string): string {
  switch (refused) {
    case "agent":
      return "That agent is not there any more.";
    case "name":
      return `${group} is not a group an agent is given.`;
    case "host":
      return "On this server every agent runs as Nouride itself, so none can be given a group of its own.";
    case "old":
      return "Nouride's helper on this server is older than Nouride itself, so it cannot give a group. Whoever runs the server can bring it up to date.";
    case "refused":
      return `${group} cannot be given to an agent on this server.`;
    case "already":
      return `The agent has ${group} already.`;
    case "unknown":
      return `Nouride did not give the agent ${group}, so it is not Nouride's to take away.`;
    case "conflict":
      return CHANGED_MEANWHILE;
    case "unsaved":
      return NOT_CHANGED;
  }
}

export function registerMachineGroupRoutes(control: ControlApp, deps: ControlDeps): void {
  control.get("/agents/:id/machine-groups", (c) => {
    if (!deps.machineGroups) return c.json(UNAVAILABLE, 501);
    const id = c.req.param("id");
    const listed = deps.machineGroups.list(id);
    if (!listed) return c.json({ error: `no agent "${id}"` }, 404);
    return c.json(listed satisfies AgentMachineGroups);
  });

  control.post("/agents/:id/machine-groups", async (c) => {
    if (!deps.machineGroups) return c.json(UNAVAILABLE, 501);
    const principal = c.get("principal");
    if (!atLeast(principal, "admin")) return c.json({ error: "admin only" }, 403);
    const body = ((await jsonBody(c)) ?? {}) as Record<string, unknown>;
    if (typeof body.group !== "string" || !body.group.trim()) return c.json({ error: "group must be a group's name", plain: "Name the group, as the machine calls it." }, 400);
    const result = await deps.machineGroups.add({ agentId: c.req.param("id"), group: body.group, actor: principal.actor });
    if (!result.ok) return c.json({ error: result.error, plain: plainOf(result.refused, body.group.trim()) }, STATUS[result.refused]);
    return c.json(result satisfies MachineGroupChanged);
  });

  control.delete("/agents/:id/machine-groups", async (c) => {
    if (!deps.machineGroups) return c.json(UNAVAILABLE, 501);
    const principal = c.get("principal");
    if (!atLeast(principal, "admin")) return c.json({ error: "admin only" }, 403);
    const group = c.req.query("group") ?? "";
    if (!group.trim()) return c.json({ error: "group must name one of the agent's groups", plain: "Name the group to take away." }, 400);
    const result = await deps.machineGroups.remove({ agentId: c.req.param("id"), group, actor: principal.actor });
    if (!result.ok) return c.json({ error: result.error, plain: plainOf(result.refused, group.trim()) }, STATUS[result.refused]);
    return c.json(result satisfies MachineGroupChanged);
  });
}
