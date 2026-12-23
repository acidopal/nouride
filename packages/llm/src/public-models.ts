/**
 * What a public list of models says of one: how many tokens a request to it may hold, and how long a reply may be.
 *
 * The list is models.dev's `api.json`: every provider's models, each with its `limit`. The same model is listed by
 * dozens of providers and a few of them state a smaller figure, so a model's is the one most of them agree on, and the
 * smaller of two that tie. Read down to those two numbers a model, because the whole list is seven megabytes.
 */

import { normalizeModelId } from "./tokens.ts";

/** By a model's plain name (`plainName`): its window, and the most one reply may be, 0 where the list does not say. */
export type PublicModelList = Record<string, readonly [window: number, output: number]>;

/** What an id ends with that is not the model's name: an effort, a gateway's word for one, a snapshot's date. */
const SUFFIX = /-(?:none|minimal|low|medium|high|xhigh|max|thinking|fast|latest|preview|free|\d{8}|\d{4}-\d{2}-\d{2})$/;

/** `.`, `_` and `-` are one separator: Copilot writes `claude-opus-4.6` for Anthropic's `claude-opus-4-6`. */
const plainName = (id: string): string => id.toLowerCase().replace(/[._]/g, "-");

const whole = (value: unknown, least: number): number | null => (typeof value === "number" && Number.isInteger(value) && value >= least ? value : null);

function agreed(values: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

/** The list as fetched, read down to the two numbers. What does not read is left out; nothing readable is null. */
export function readPublicModels(body: unknown): PublicModelList | null {
  if (!body || typeof body !== "object") return null;
  const said = new Map<string, { windows: number[]; outputs: number[] }>();
  for (const provider of Object.values(body)) {
    const models = (provider as { models?: unknown } | null)?.models;
    if (!models || typeof models !== "object") continue;
    for (const [id, model] of Object.entries(models)) {
      const limit = (model as { limit?: { context?: unknown; input?: unknown; output?: unknown } } | null)?.limit;
      // `input` where it is stated: the most a request may hold, where `context` counts the reply too.
      const window = whole(limit?.input, 1024) ?? whole(limit?.context, 1024);
      if (window === null) continue;
      const name = plainName(normalizeModelId(id));
      const of = said.get(name) ?? { windows: [], outputs: [] };
      said.set(name, of);
      of.windows.push(window);
      const output = whole(limit?.output, 1);
      if (output !== null) of.outputs.push(output);
    }
  }
  return said.size > 0 ? Object.fromEntries([...said].map(([name, of]) => [name, [agreed(of.windows), agreed(of.outputs)]])) : null;
}

/** The list's figures for a model, by its id as an agent names it; null where the list has no such model. */
export function publicLimits(list: PublicModelList, model: string): { window: number; output: number | null } | null {
  // The second is for a variant said after a colon (`vendor/name:free`), where the first reads a route before one.
  for (const id of [normalizeModelId(model), normalizeModelId(model.replace(/:[^:/]*$/, ""))]) {
    for (let name = plainName(id); name; name = SUFFIX.test(name) ? name.replace(SUFFIX, "") : "") {
      const found = Object.hasOwn(list, name) ? list[name] : undefined;
      if (found) return { window: found[0], output: found[1] || null };
    }
  }
  return null;
}
