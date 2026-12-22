/**
 * What a person reads when an agent's `nouride agent machine-group add|rm` asks them: which agent gets or loses what,
 * in one sentence made from the call, and whether the agent asks it for itself.
 *
 * The command line alone ("nouride agent machine-group add nadine docker") says it in the machine's words, and the
 * person answering is not asked to know what a group is: the sentence says what the agent's commands may do after a
 * yes. For a group whose members control the whole machine (`givesWholeMachine`), it says that too.
 */

import { givesWholeMachine } from "@nouride/shared";

/** `agent machine-group add|rm <id> <group>` read once, as its question and its refusal both read it. */
export function machineGroupWords(argv: readonly string[]): { change: "add" | "rm"; agent: string; group: string } | null {
  const [verb, noun, change, ...rest] = argv;
  if (verb !== "agent" || noun !== "machine-group" || (change !== "add" && change !== "rm")) return null;
  const [agent, group, ...more] = rest.filter((word) => !word.startsWith("-"));
  return agent && group && more.length === 0 ? { change, agent, group } : null;
}

/**
 * The sentence for `argv` (the CLI's words after `nouride`, as it dispatches them) asked by `asker`; null for any
 * other command, or one the CLI refuses before anything is asked. With no full stop of its own: the approval puts one
 * after a reason.
 */
export function machineGroupAsked(argv: readonly string[], asker: string): string | null {
  const read = machineGroupWords(argv);
  if (!read) return null;
  const { change, agent, group } = read;
  const own = agent === asker;
  const whose = own ? "its" : `${agent}'s`;
  if (change === "rm") {
    const asks = own ? `${asker} asks, for itself, to leave this machine's \`${group}\` group` : `${asker} asks to take ${agent} out of this machine's \`${group}\` group`;
    return `${asks}: ${whose} commands can then no longer do what that group may`;
  }
  const asks = own ? `${asker} asks, for itself, to be put in this machine's \`${group}\` group` : `${asker} asks to put ${agent} in this machine's \`${group}\` group`;
  const whole = givesWholeMachine(group) ? `. With \`${group}\`, ${agent} can control the whole machine` : "";
  return `${asks}: ${whose} commands can then do what that group may${whole}`;
}
