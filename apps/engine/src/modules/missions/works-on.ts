/**
 * What a mission's work runs on: its agent's stronger model.
 *
 * A mission is the long work an agent finishes alone, with nobody reading along to catch a wrong step, so every turn of
 * it takes the agent's `high` tier: the stronger model its page names for hard work, and the model it is on already
 * where none is named, since `high` unset is the agent's own (`turnTierModel`). An agent on a model is sent that
 * model's name with the turn's requests; one a coding CLI answers has the mission's own session set to the CLI's
 * stronger model, its chats' sessions left as they are. The checks, the reviewer and the helpers a mission starts keep
 * the tiers they had: the reviewer is on `high` by its own rule, a helper on the tier its brief asks for.
 */

import { effortOnCli, tierEffort, turnTierModel, type AgentTiers, type CliTiers, type InstallTiers, type LlmEffort, type ModelTier, type TierEfforts } from "@nouride/shared";
import type { MissionWorksOn } from "@nouride/wire";

/** The tier every turn of a mission's work runs on (`TurnShape.tier`). */
export const MISSION_TIER: ModelTier = "high";

/** What is known of the coding CLI that answers a mission's agent, for what the mission is said to work on. */
export interface WorksOnCli {
  /** The CLI by its name: "Claude Code". */
  name: string;
  /** The model its last session opened on, as the CLI named it; null before its first. */
  runsOn: string | null;
  /** The stronger model the mission's own session could not be set to; null where it took it, or has not opened yet. */
  kept: string | null;
}

/** An agent as what a mission works on is read from it: its models, the efforts its tiers work at, its coding CLI. */
export interface WorksOnAgent {
  llm: AgentTiers & TierEfforts & { effort?: LlmEffort };
  external?: (CliTiers & { effort?: string }) | undefined;
}

/** What a person or its agent chose for one mission, over what it takes by itself (`choice.ts`). */
interface Chosen {
  model?: string;
  effort?: string;
}

/**
 * The effort a mission's turns ask for, by the rule its turn is given it (`pipeline/turn-request.ts`): the one chosen
 * for it first, else the high tier's (the pack's own, else the install's), else the agent's own. With the one it takes
 * by itself where one was chosen, for its picker to offer back.
 */
function effortOf(config: WorksOnAgent, install: TierEfforts, chosen: string | undefined): Pick<MissionWorksOn, "effort" | "effortChosen" | "ownEffort"> {
  const own = tierEffort(config.llm, install, MISSION_TIER) ?? effortOnCli(config);
  if (chosen) return { effort: chosen, effortChosen: true, ...(own ? { ownEffort: own } : {}) };
  return own ? { effort: own } : {};
}

/**
 * What a mission of this agent works on, as its page and its start notice say it: the model of `MISSION_TIER` on what
 * answers the agent's turns, by the same rule its turn is given it (`turnTierModel`), so the words and the work cannot
 * part. A model chosen for this mission (`chosen`, its conversation's own, as `equip` reads it first) comes
 * before the tier, with the one it takes by itself as `own`, for its picker to offer back. Where its coding CLI stayed
 * on the agent's own model, that is the model, and the one it was asked for is named as kept. And the effort it works
 * at, read the same way.
 */
export function worksOnOf(config: WorksOnAgent, install: InstallTiers & TierEfforts, cli: WorksOnCli | null, chosen: Chosen = {}): MissionWorksOn {
  return { ...modelOf(config, install, cli, chosen.model), ...effortOf(config, install, chosen.effort) };
}

function modelOf(config: WorksOnAgent, install: InstallTiers, cli: WorksOnCli | null, chosen: string | undefined): MissionWorksOn {
  const { model, asked } = turnTierModel(config, install, MISSION_TIER);
  const named = (name: string | null | undefined) => (name ? { model: name } : {});
  const own = config.external && cli ? model || cli.runsOn : model;
  const picked = chosen ? { chosen: true, ...(own ? { own } : {}) } : {};
  if (!config.external || !cli) return chosen ? { model: chosen, stronger: false, ...picked } : { ...named(model), stronger: asked !== undefined };
  if (cli.kept !== null) return { ...named(config.external.model ?? cli.runsOn), cli: cli.name, stronger: false, kept: cli.kept, ...picked };
  return chosen ? { model: chosen, cli: cli.name, stronger: false, ...picked } : { ...named(model || cli.runsOn), cli: cli.name, stronger: asked !== undefined };
}

/**
 * The line a mission's start notice says of it, in the chat it reports to: the model by name, and that a stronger one
 * costs more than the agent's own, which is why it is said at all.
 */
export function worksOnLine(on: MissionWorksOn): string {
  // The effort after the model's name, where one is asked for: a level chosen for it is said as chosen.
  const at = on.effort ? ` at ${on.effort}${on.effortChosen && !on.chosen ? " (chosen for this mission)" : ""}` : "";
  const named = on.model ? `, \`${on.model}\`${at}` : on.cli ? `, ${on.cli}'s default${at}` : at;
  if (on.kept) return `Works on its own model${named}: ${on.cli ?? "its coding CLI"} could not switch to ${on.chosen ? `\`${on.kept}\`, chosen for this mission` : `its stronger model, \`${on.kept}\``}.`;
  // A pick for this mission: said as one, which is why it is this model and not the agent's own or its stronger one.
  if (on.chosen) return `Works on \`${on.model}\`${at}, chosen for this mission.`;
  return on.stronger ? `Works on its stronger model${named}, which costs more than its own.` : `Works on its own model${named}: no stronger model is set.`;
}

/**
 * What the missions ask of the daemon to say it (`MissionsDeps.worksOn`): the agent as it is loaded now, the install's
 * tiers, and its coding CLI where one answers it. Null for an agent that is gone.
 */
export function worksOnPort(daemon: {
  agent: (agentId: string) => { config: WorksOnAgent } | undefined;
  install: () => InstallTiers & TierEfforts;
  cli: (agentId: string, missionId: string) => WorksOnCli | null;
  /** The model and the effort chosen for the mission, kept on its conversation; each absent for what it takes by itself. */
  chosen: (agentId: string, missionId: string) => Chosen;
}): (mission: { id: string; agentId: string }) => MissionWorksOn | null {
  return (mission) => {
    const agent = daemon.agent(mission.agentId);
    return agent ? worksOnOf(agent.config, daemon.install(), agent.config.external ? daemon.cli(mission.agentId, mission.id) : null, daemon.chosen(mission.agentId, mission.id)) : null;
  };
}
