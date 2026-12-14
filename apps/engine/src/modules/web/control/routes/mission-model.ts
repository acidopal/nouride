/**
 * A mission's model and effort, picked by a person on its page:
 *
 *   POST /missions/:id/model   { model?, effort? }   each a value, or null for what it takes by itself
 *
 * Kept where `/model` and `/effort` keep a chat's, on the mission's own conversation, which its turns read before the
 * tier they take: so a choice is that mission's alone, counts from its next turn, goes with its conversation, and is
 * dropped with every other choice of the agent's when what answers the agent is changed. A draft has no conversation
 * yet: the choice makes its row, which its first turn takes up.
 *
 * Whoever may change the mission may pick, since a choice changes what it costs. An ended one is not changed. What a
 * choice is held to is the missions' own (`missions/choice.ts`): a coding CLI's to the models and the levels it
 * offers, the CLI asked first where none is listed yet; a model's name is not checked, as `/model` does not check one,
 * and a wrong one meets its provider's answer at the next turn.
 */

import type { MissionWorksOn } from "@nouride/wire";
import type { LoadedAgent } from "@nouride/shared";
import { choiceRefused } from "@/modules/missions/choice.ts";
import { isFinal } from "@/modules/missions/types.ts";
import { atLeast } from "@/modules/users/auth.ts";
import { jsonBody } from "../payloads.ts";
import { choicePlain } from "../plain.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { thingOfMission, thingsFor } from "../whose.ts";
import { OFFERED_WAIT_MS } from "./chat-choices.ts";

/**
 * Its coding CLI asked for what it offers, where none is listed yet (a CLI just updated), before a choice is held to
 * the list. A disabled agent's CLI is not started to ask: what is kept is read. Still none: a name is taken as written.
 */
export async function listedFirst(deps: ControlDeps, agent: LoadedAgent | undefined): Promise<void> {
  if (agent?.config.external && agent.config.enabled && deps.externalAgents) await deps.externalAgents.offeredNow(agent, OFFERED_WAIT_MS);
}

/** What the page says once a choice is kept: what changed, and from when. */
function keptPlain(choice: { model?: string | null; effort?: string | null }, started: boolean): string {
  const what = "model" in choice && "effort" in choice ? "this model and effort" : "effort" in choice ? "this effort" : "this model";
  return started ? `Saved. It works on ${what} from its next turn.` : `Saved. It starts on ${what}.`;
}

/** The same for the command line: each part by its value, or that it is back on what the mission takes by itself. */
function keptNote(choice: { model?: string | null; effort?: string | null }): string {
  const parts = (["model", "effort"] as const).filter((key) => key in choice);
  const back = parts.filter((key) => choice[key] === null);
  if (back.length === parts.length) return `Back on the ${back.join(" and the ")} it takes by itself, from its next turn.`;
  return `Kept for this mission: ${parts.map((key) => (choice[key] === null ? `the ${key} it takes by itself` : `\`${choice[key]}\``)).join(" and ")} from its next turn.`;
}

/** Registered before `/missions/:id/:verb`, which would take `model` for a verb it does not know. */
export function registerMissionModelRoute(control: ControlApp, deps: ControlDeps): void {
  control.post("/missions/:id/model", async (c) => {
    const missions = deps.missions;
    if (!missions) return c.json({ error: "missions are not run in this process" }, 501);
    const principal = c.get("principal");
    if (!atLeast(principal, "operator")) return c.json({ error: "operator only" }, 403);
    const mission = missions.find(c.req.param("id"));
    if (!mission || !thingsFor(deps, principal).changes(thingOfMission(mission))) return c.json({ error: "no such mission", plain: "This mission is not there any more. Reload the list." }, 404);
    if (isFinal(mission.status)) return c.json({ error: "the mission has ended", plain: "This mission has ended. Its model is not changed." }, 409);
    const body = (await jsonBody(c)) ?? {};
    if (!("model" in body) && !("effort" in body)) return c.json({ error: "send { model } or { effort }: a value, or null for what it takes by itself" }, 400);
    const agent = deps.registry.get(mission.agentId);
    if (!agent) return c.json({ error: "no such agent", plain: "Its agent is not there any more." }, 404);
    await listedFirst(deps, agent);
    const kept = missions.choose(mission, { ...("model" in body ? { model: body.model } : {}), ...("effort" in body ? { effort: body.effort } : {}) });
    if ("refused" in kept) return c.json({ error: choiceRefused(kept.refused), plain: choicePlain(kept.refused) }, 400);
    deps.audit.record({ action: "mission_model", actor: principal.actor, agentId: mission.agentId, details: { mission: mission.id, ...kept.choice } });
    const worksOn = missions.worksOn(mission);
    return c.json({ ...(worksOn ? { worksOn } : {}), note: keptNote(kept.choice), plain: keptPlain(kept.choice, mission.startedAt !== null) } satisfies { worksOn?: MissionWorksOn; note: string; plain: string });
  });
}
