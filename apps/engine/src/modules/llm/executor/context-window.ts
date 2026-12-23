/**
 * The context window a model is budgeted at, where that number comes from — and saying once when it is a guess.
 */

import { contextWindowInfo } from "@nouride/llm";
import { createLogger } from "@nouride/shared";
import type { UnstatedWindow } from "../catalog.ts";

const log = createLogger("llm.executor");

/**
 * Model ids already reported as having no known context window.
 *
 * Per process, not per turn: the fact is a property of the configuration, and repeating it on every
 * message would bury the log of the deployment it is trying to warn about.
 */
const unknownContextWindows = new Set<string>();

export function warnOnceAboutContextWindow(model: string, assumed: number): void {
  if (unknownContextWindows.has(model)) return;
  unknownContextWindows.add(model);
  log.warn("no known context window for this model, so assuming one", {
    model,
    assumed,
    hint:
      "If the real window is larger, set [llm] context_window in the agent's pack, or have its gateway state the" +
      " model's window in /models (Nougate does where it knows it). Until then history and tool output are trimmed" +
      " to fit the assumed one.",
  });
}

/** Where a model's window came from: the pack wrote it down, the gateway states it, the public list or the family table has it, or none. */
type WindowSource = "pack" | "gateway" | "catalog" | "table" | "default";

/**
 * What a model nobody knows is planned at behind a gateway. The models served that way hold this and more, and one that
 * holds less says so in its refusal, which is remembered (`ModelCatalog.overflowed`). One on the person's own model
 * server keeps the table's smaller default: such a server can cut a long request without a word.
 */
const UNKNOWN_BEHIND_A_GATEWAY = 200_000;

/**
 * The window a turn on `model` is budgeted against, and where the number came from — first that has one wins:
 *
 * 1. the pack's `[llm] context_window`, and only for the model it was written against — a `/model` override points at
 *    something else, and carrying a hand-written window across to it is how a 32k model gets a 1M budget;
 * 2. what the agent's gateway states for the model in its `/models` listing (`llm/catalog.ts`);
 * 3. the public list of models: what the model's route gives it, else what it has anywhere (`llm/public-models.ts`);
 * 4. the table of model families (`contextWindowInfo`, `@nouride/llm`);
 * 5. a guess, which `doctor` and the log say out loud.
 *
 * From the third on, no more than the route is known to take (`UnstatedWindow.ceiling`).
 *
 * Pure, so a turn (`prepareTurn`) and `/status` (`doctor`) give the same answer.
 */
export function contextWindowFor(input: { model: string; packModel: string; declared?: number; stated: number | null; unstated?: UnstatedWindow }): { tokens: number; source: WindowSource } {
  if (input.declared !== undefined && input.model === input.packModel) return { tokens: input.declared, source: "pack" };
  if (input.stated !== null) return { tokens: input.stated, source: "gateway" };
  const { listed = null, ceiling = null, local = true } = input.unstated ?? {};
  const most = ceiling ?? Number.POSITIVE_INFINITY;
  if (listed !== null) return { tokens: Math.min(listed, most), source: "catalog" };
  const table = contextWindowInfo(input.model);
  if (table.known) return { tokens: Math.min(table.tokens, most), source: "table" };
  return { tokens: Math.min(local ? table.tokens : UNKNOWN_BEHIND_A_GATEWAY, most), source: "default" };
}
