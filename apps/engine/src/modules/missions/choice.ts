/**
 * The model and the effort chosen for one mission: by a person as they make it or on its page, or by the agent that
 * drafts it. Read here once, so every way in refuses the same things with the same words.
 *
 * A choice is the mission's alone. It is kept on the mission's own conversation, where a chat's `/model` and `/effort`
 * keep theirs and where its turns read them before the tier they take (`pipeline/turn-request.ts`), so nothing of the
 * agent's own changes, and what answers the agent being changed drops it with every other choice.
 *
 * A model's name is one word and is not checked against a provider's list, as `/model` checks none: a wrong one meets
 * its provider's answer at the next turn. An agent a coding CLI answers is held to what its CLI offers, since a session
 * is switched only to a model it lists, and a level only to one it has for that model.
 */

import { effortRefusal, LLM_EFFORTS, modelNamed } from "@nouride/shared";

/** A value to work on, null for what the mission takes by itself, absent for as it is. */
export interface MissionChoice {
  model?: string | null;
  effort?: string | null;
}

/** What the agent's coding CLI offers, each empty where no CLI answers it or it has listed none yet. */
export interface Offered {
  models: readonly string[];
  efforts: readonly string[];
}

const NOTHING_OFFERED: Offered = { models: [], efforts: [] };

/**
 * Why a choice is none, as a kind with what it is about: the page words it for a person (`web/control/plain.ts`), and
 * `choiceRefused` says it for the agent that named it, the command line and the log.
 */
export type ChoiceRefusal =
  | { why: "model-not-text" }
  | { why: "model-not-one-word" }
  | { why: "model-not-offered"; model: string; offered: readonly string[] }
  | { why: "effort-not-text" }
  | { why: "effort-no-level"; level: string }
  | { why: "effort-not-offered"; level: string; offered: readonly string[] }
  | { why: "not-kept" };

/** A refused choice in a sentence the agent that made it can act on: what was wrong, and what is offered where that is known. */
export function choiceRefused(refusal: ChoiceRefusal): string {
  switch (refusal.why) {
    case "model-not-text":
      return "`model` is a model's name, or null for the model it takes by itself";
    case "model-not-one-word":
      return "`model` is one word: a model's name as its provider or its coding CLI takes it";
    case "model-not-offered":
      return `its coding CLI does not offer \`${refusal.model}\` (it offers: ${refusal.offered.join(", ")})`;
    case "effort-not-text":
      return "`effort` is a level, or null for the effort it takes by itself";
    case "effort-no-level":
      return `\`${refusal.level}\` is not a level: ${LLM_EFFORTS.join(", ")}`;
    case "effort-not-offered":
      return `its coding CLI does not offer \`${refusal.level}\` for the model it is on (it offers: ${refusal.offered.join(", ")})`;
    case "not-kept":
      return "a mission's model and effort are not chosen in this process";
  }
}

/** A choice as sent, read: what to keep, or why it is no choice. */
function missionChoiceOf(raw: { model?: unknown; effort?: unknown }, offered: Offered): { choice: MissionChoice } | { refused: ChoiceRefusal } {
  const choice: MissionChoice = {};
  if (raw.model !== undefined) {
    const read = modelNamed(raw.model);
    if ("refused" in read) return { refused: { why: read.refused === "not-text" ? "model-not-text" : "model-not-one-word" } };
    if (read.model !== null && offered.models.length > 0 && !offered.models.includes(read.model)) return { refused: { why: "model-not-offered", model: read.model, offered: offered.models } };
    choice.model = read.model;
  }
  if (raw.effort !== undefined) {
    if (raw.effort !== null && typeof raw.effort !== "string") return { refused: { why: "effort-not-text" } };
    const level = (raw.effort ?? "").trim().toLowerCase();
    if (level === "" || level === "default" || level === "reset") choice.effort = null;
    else {
      // A level its coding CLI names itself is kept as the CLI writes it.
      const named = offered.efforts.find((one) => one.toLowerCase() === level) ?? level;
      const refusal = effortRefusal(named, offered.efforts);
      if (refusal === "no-level") return { refused: { why: "effort-no-level", level } };
      if (refusal === "not-offered") return { refused: { why: "effort-not-offered", level, offered: offered.efforts } };
      choice.effort = named;
    }
  }
  return { choice };
}

/** Whether a choice names anything to keep: one with nothing in it, or all of it "by itself" on a new mission, keeps nothing. */
function namesSomething(choice: MissionChoice): boolean {
  return (choice.model ?? null) !== null || (choice.effort ?? null) !== null;
}

/** What keeping a choice asks of the daemon (`MissionsDeps`). */
interface ChoicePorts {
  offered?: (agentId: string) => Offered;
  choose?: (mission: { id: string; agentId: string }, choice: MissionChoice) => void;
}

/**
 * Keep a choice for one mission, held to what its agent's coding CLI offers; or why it is none, and then nothing is
 * kept. For a mission that is there already: a draft's or an open one's, from its page or its agent's `edit`.
 */
export function keepChoice(ports: ChoicePorts, mission: { id: string; agentId: string }, raw: { model?: unknown; effort?: unknown }): { choice: MissionChoice } | { refused: ChoiceRefusal } {
  const read = missionChoiceOf(raw, ports.offered?.(mission.agentId) ?? NOTHING_OFFERED);
  if ("refused" in read || Object.keys(read.choice).length === 0) return read;
  if (!ports.choose) return { refused: { why: "not-kept" } };
  ports.choose(mission, read.choice);
  return read;
}

/** Why a choice is none for this agent; null where it is one. Nothing is kept. */
export function choiceRefusal(ports: ChoicePorts, agentId: string, raw: { model?: unknown; effort?: unknown }): ChoiceRefusal | null {
  const read = missionChoiceOf(raw, ports.offered?.(agentId) ?? NOTHING_OFFERED);
  return "refused" in read ? read.refused : null;
}

/**
 * A new mission's choice, read before the mission is made, so one that is refused makes nothing; `keep` is called
 * once it is made. One that names nothing keeps nothing: it takes its agent's stronger model and that model's effort.
 */
export function choiceAtStart(ports: ChoicePorts, request: { agentId: string; model?: string; effort?: string }): { keep: (mission: { id: string; agentId: string }) => void } | { refused: string } {
  const read = missionChoiceOf({ ...(request.model !== undefined ? { model: request.model } : {}), ...(request.effort !== undefined ? { effort: request.effort } : {}) }, ports.offered?.(request.agentId) ?? NOTHING_OFFERED);
  if ("refused" in read) return { refused: choiceRefused(read.refused) };
  if (!namesSomething(read.choice)) return { keep: () => {} };
  const choose = ports.choose;
  if (!choose) return { refused: choiceRefused({ why: "not-kept" }) };
  return { keep: (mission) => choose(mission, read.choice) };
}
