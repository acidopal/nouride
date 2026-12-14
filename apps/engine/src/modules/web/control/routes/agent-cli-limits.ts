import type { AgentCliLimits } from "@nouride/wire";
import { agentLimits } from "@/modules/external-agents/agent-limits.ts";
import { atLeast } from "@/modules/users/auth.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { NOT_RUNNING } from "../plain.ts";

/**
 * The limits of the account a coding-CLI agent answers with now (`agent-limits.ts`): the ring in its chat's header.
 * 404 for an agent no coding CLI answers, which has no ring. Who may see the accounts, as on the Models page.
 */
export function registerAgentCliLimitsRoute(control: ControlApp, deps: ControlDeps): void {
  control.get("/agents/:id/cli-limits", async (c) => {
    if (!deps.externalAgents) return c.json({ error: "external agents are not available on this daemon", plain: NOT_RUNNING }, 501);
    if (!atLeast(c.get("principal"), "operator")) return c.json({ error: "operator only" }, 403);
    const agent = deps.registry.get(c.req.param("id"));
    const limits = agent ? await agentLimits(deps.externalAgents, agent, Date.now()) : null;
    if (!limits) return c.json({ error: `no agent "${c.req.param("id")}" on a coding CLI here` }, 404);
    return c.json(limits satisfies AgentCliLimits);
  });
}
