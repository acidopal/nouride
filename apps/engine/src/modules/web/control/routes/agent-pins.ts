/**
 * Which agents an account pinned, and in what order: the Agents page's pins and the drag that orders them. Each
 * account's own (`AgentPinStore`), so whoever is signed in changes theirs, one that only looks included: nobody else's
 * lists follow it (`OWN_PATHS` in `guard.ts`).
 *
 * The whole list is sent each time, in its order: a pin, an unpin and a drag are each the list as it stands after.
 */

import type { ControlApp, ControlDeps } from "../types.ts";
import { jsonBody } from "../payloads.ts";

export function registerAgentPinRoutes(control: ControlApp, deps: ControlDeps): void {
  control.post("/agents/pins", async (c) => {
    const principal = c.get("principal");
    const account = principal.user?.id;
    if (!account) return c.json({ error: "pins are an account's own, and the control token has none", plain: "Sign in with an account to pin agents: each account has pins of its own." }, 403);
    const body = ((await jsonBody(c)) ?? {}) as Record<string, unknown>;
    const pins = Array.isArray(body.pins) && body.pins.every((id): id is string => typeof id === "string") ? body.pins : null;
    if (!pins) return c.json({ error: "pins is the list of pinned agents' ids, in order" }, 400);
    const before = deps.registry.pins(account);
    // Each refusal is a state the page does not offer (a twelfth pin, the orchestrator's, an agent that is gone): the
    // page was drawn before something changed.
    const refused = deps.registry.setPins(account, pins);
    if (refused) return c.json({ error: refused, plain: "The pinned agents were not changed: this page is out of date. Reload it and try again." }, 400);
    deps.audit.record({ action: "agents_pinned", actor: principal.actor, details: { pins, before } });
    return c.json({ ok: true, pins: deps.registry.pins(account) } satisfies { ok: true; pins: string[] });
  });
}
