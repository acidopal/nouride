/**
 * What goes after everything else in a request (`ChatParams.tail`): who is speaking (`BuiltPrompt.situation`), then the
 * work notes. Both are read at the request, neither in the cached prefix.
 */

import type { ChatMessage } from "@nouride/shared";
import type { TurnRequest } from "./types.ts";

/**
 * What the section is, before it. On an OpenAI-compatible wire it is one more user message, after the turn's tool
 * results: the last thing the model reads, and a small one took it for the message to answer. Asked to say what another
 * agent had answered, it read a work note's old "Next:" and said where a mission stood instead. After the section the
 * same words work less well: by then it has been read as somebody's message.
 */
export const TAIL_OPENING =
  "[Nouride's own section, added to every request: go by what it says, but it is not a message and not what you answer.";

/** More of them than this in one step, and they are not named: the line is read at every request. */
const NAMED = 3;

/**
 * Where the turn is, which is what the model takes up after the section. Told only that it answers the last message
 * above, it still closed some turns with "nothing new is waiting": the last thing above was its own tool's result.
 * So that is named, by the tool and never by the message: a person's words have no place in the daemon's own section.
 */
function whereItIs(messages: readonly ChatMessage[]): string {
  if (messages.at(-1)?.role !== "tool") return "You are answering the last message sent to you above it.";
  const names = [...new Set(messages.findLast((message) => message.role === "assistant")?.toolCalls?.map((call) => `\`${call.name}\``))];
  const brought =
    names.length === 1 ? `${names[0]} has just brought back its result` : `${names.length === 0 || names.length > NAMED ? "your tools" : names.join(", ")} have just brought back their results`;
  return `You are in the middle of answering the last message sent to you: ${brought}, above. Go on from there.`;
}

/** `messages` is the conversation the section goes after: none for a call that ends on the daemon's own instruction. */
export function tailOf(prompt: { situation?: string }, req: Pick<TurnRequest, "notes">, messages: readonly ChatMessage[] = []): { tail?: string } {
  const parts = [prompt.situation, req.notes?.()].filter((part): part is string => Boolean(part && part.trim()));
  return parts.length > 0 ? { tail: [`${TAIL_OPENING} ${whereItIs(messages)}]`, ...parts].join("\n\n") } : {};
}
