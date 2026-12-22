/**
 * What goes after everything else in a request (`ChatParams.tail`): who is speaking (`BuiltPrompt.situation`), then the
 * work notes. Both are read at the request, neither in the cached prefix.
 */

import type { TurnRequest } from "./types.ts";

/**
 * What the section is, before it. On an OpenAI-compatible wire it is one more user message, after the turn's tool
 * results: the last thing the model reads, and a small one took it for the message to answer. Asked to say what another
 * agent had answered, it read a work note's old "Next:" and said where a mission stood instead. After the section the
 * same words work less well: by then it has been read as somebody's message.
 */
export const TAIL_OPENING =
  "[Nouride's own section, added to every request: go by what it says, but it is not a message and not what you answer. " +
  "You are answering the last message sent to you above it, with what your tools have brought back since.]";

export function tailOf(prompt: { situation?: string }, req: Pick<TurnRequest, "notes">): { tail?: string } {
  const parts = [prompt.situation, req.notes?.()].filter((part): part is string => Boolean(part && part.trim()));
  return parts.length > 0 ? { tail: [TAIL_OPENING, ...parts].join("\n\n") } : {};
}
