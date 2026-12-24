/**
 * Which agent is signed in to which site, as the Secrets page lists it under Sign-ins (`setup/agent-copies.ts`): listed
 * for anyone signed in, as the saved secrets' names are, and taken from an agent by an admin. What a sign-in holds is
 * never read or said: a row is a site, an account, an agent, and where in its folder it is.
 *
 * `DELETE /sign-ins?agent=&site=&account=`: what the agent has of it is deleted, with every other sign-in it keeps in
 * that same browser; the other agents keep theirs.
 */

import type { AgentSignIn } from "@nouride/wire";
import { atLeast } from "@/modules/users/auth.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { INCOMPLETE, NOT_RUNNING } from "../plain.ts";

const UNAVAILABLE = { error: "agents' sign-ins are not available on this daemon", plain: NOT_RUNNING };

export function registerSignInRoutes(control: ControlApp, deps: ControlDeps): void {
  control.get("/sign-ins", async (c) => {
    if (!deps.agentCopies) return c.json(UNAVAILABLE, 501);
    const signIns = (await deps.agentCopies.standing()).map(({ agentId, site, account, place, signedInAt }) => ({ agentId, site, account, place, signedInAt: signedInAt || null }));
    return c.json({ signIns } satisfies { signIns: AgentSignIn[] });
  });

  control.delete("/sign-ins", async (c) => {
    if (!deps.agentCopies) return c.json(UNAVAILABLE, 501);
    const principal = c.get("principal");
    if (!atLeast(principal, "admin")) return c.json({ error: "admin only" }, 403);
    const [agentId, site, account] = ["agent", "site", "account"].map((name) => (c.req.query(name) ?? "").trim());
    if (!agentId || !site || !account) return c.json({ error: "an agent, a site and an account are required (?agent=…&site=…&account=…)", plain: INCOMPLETE }, 400);
    const result = await deps.agentCopies.remove({ agentId, site, account, actor: principal.actor });
    if (result.ok) return c.json({ ok: true } satisfies { ok: true });
    if (result.why === "none") return c.json({ error: result.error, plain: "That sign-in is not there any more. Reload the page." }, 404);
    return c.json({ error: result.error, plain: "Not all of it could be deleted, so it is still listed. Try again in a moment." }, 500);
  });
}
