/**
 * A saved secret given to an agent's own commands by a person's yes to its `nouride secret give`, and the one run that
 * yes covers. A command handed a secret it is bound to asks as a credential leaving (`exec-secrets.ts`): right after the
 * give it asked again, two questions for one wish. So that yes also covers the first command of the same agent, in the
 * same turn the give ran in (in a group, another person's message is another turn), within ten minutes, handed that
 * secret and no other it is bound to, where nothing else about the command would ask. A later run, another program's
 * secret, another turn or a give to another agent asks as before.
 */

import type { ToolContext } from "@nouride/shared";

/** How long a give's yes covers its first run. */
const COVERS_MS = 10 * 60_000;

interface Given {
  agentId: string;
  gatewayId: string;
  chatId: string;
  /** The turn the give ran in; where a call has none, the person whose message it served. */
  turn: string;
  secret: string;
  at: number;
}

const given: Given[] = [];

type Where = Pick<ToolContext, "agentId" | "gatewayId" | "chatId" | "turnId" | "senderId">;

const turnOf = (at: Where) => at.turnId ?? `sender:${at.senderId}`;
const sameChat = (one: Given, at: Where) => one.agentId === at.agentId && one.gatewayId === at.gatewayId && one.chatId === at.chatId && one.turn === turnOf(at);

/** A person's yes to giving `secret` to the agent's own commands, in this conversation, now. */
export function noteGiven(at: Where, secret: string, now = Date.now()): void {
  for (let index = given.length - 1; index >= 0; index -= 1) {
    const one = given[index]!;
    if (now - one.at > COVERS_MS || (sameChat(one, at) && one.secret === secret)) given.splice(index, 1);
  }
  given.push({ agentId: at.agentId, gatewayId: at.gatewayId, chatId: at.chatId, turn: turnOf(at), secret, at: now });
}

/** Whether a give's yes covers this command, handed `bound` alone: it does once, and is then spent. */
export function takeGiven(at: Where, bound: readonly string[], now = Date.now()): boolean {
  if (bound.length !== 1) return false;
  const index = given.findIndex((one) => sameChat(one, at) && one.secret === bound[0] && now - one.at <= COVERS_MS);
  if (index < 0) return false;
  given.splice(index, 1);
  return true;
}
