/**
 * Which agents are pinned, and in what order: the Agents page's pins and the drag that orders them. One order for the
 * box (`AgentRegistry`), as its office is one, so it is an admin's to change: every person's lists follow it.
 *
 * The whole list is sent each time, in its order: a pin, an unpin and a drag are each the list as it stands after.
 */

import { atLeast } from "@/modules/users/auth.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { jsonBody } from "../payloads.ts";

export function registerAgentPinRoutes(control: ControlApp, deps: ControlDeps): void {
  control.post("/agents/pins", async (c) => {
    const principal = c.get("principal");
    if (!atLeast(principal, "admin")) return c.json({ error: "admin only", plain: "Only an admin changes which agents are pinned and their order." }, 403);
    const body = ((await jsonBody(c)) ?? {}) as Record<string, unknown>;
    const pins = Array.isArray(body.pins) && body.pins.every((id): id is string => typeof id === "string") ? body.pins : null;
    if (!pins) return c.json({ error: "pins is the list of pinned agents' ids, in order" }, 400);
    const before = deps.registry.pins();
    // Each refusal is a state the page does not offer (a twelfth pin, the orchestrator's, an agent that is gone): the
    // page was drawn before something changed.
    const refused = deps.registry.setPins(pins);
    if (refused) return c.json({ error: refused, plain: "The pinned agents were not changed: this page is out of date. Reload it and try again." }, 400);
    deps.audit.record({ action: "agents_pinned", actor: principal.actor, details: { pins, before } });
    return c.json({ ok: true, pins: deps.registry.pins() } satisfies { ok: true; pins: string[] });
  });
}
