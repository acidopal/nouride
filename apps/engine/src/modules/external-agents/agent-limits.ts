/**
 * The limits of the account a coding-CLI agent answers with now, as its chat's header shows them: a ring for the
 * fullest window that holds for its model, and, pressed, that account's windows and the accounts it goes on with.
 *
 * Asked for in Telegram: a turn refused at a limit was the first a person heard of one. Read from what Nouride already
 * keeps (`account-use.ts`, at most every five minutes per account, or as the CLI said it while it worked) and from the
 * rotation's marks (`rotation.ts`); nothing here asks a maker more often than the Models page does.
 */

import type { AgentCliLimits } from "@nouride/wire";
import type { CliRow, CliUse } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import type { UseSeen } from "./account-use.ts";
import { accountsOf, fullestFor, OWN_MODEL, type AccountRotation } from "./rotation.ts";

export interface LimitsSource {
  row(id: string): CliRow | undefined;
  useOf(row: CliRow, account: string, agents: readonly LoadedAgent[]): Promise<{ seen: UseSeen | null; agents?: { id: string; seen: UseSeen | null }[] }>;
  readonly rotation: Pick<AccountRotation, "accountOf" | "limited">;
}

/**
 * The share of the fullest window that holds for `model`. An agent that names no model answers with its CLI's own,
 * which no limit names: every window holds for it. Antigravity's "Gemini Models" read 25% on the Models page and 0% in
 * the ring, its group matched against a model nobody named.
 */
function mostFor(use: CliUse | null, model: string, now: number): number {
  if (model !== OWN_MODEL) return fullestFor(use, model, now);
  let most = 0;
  for (const window of (use?.limits ?? []).flatMap((limit) => limit.windows)) if (window.resetsAt === null || window.resetsAt > now) most = Math.max(most, window.usedPercent);
  return most;
}

/** The window that holds for `model` and is fullest, among those not started again, with when it starts again. */
function fullestWindow(use: CliUse | null, model: string, now: number): AgentCliLimits["fullest"] {
  const most = mostFor(use, model, now);
  if (!use || use.limits.length === 0) return null;
  for (const limit of use.limits) {
    for (const window of limit.windows) {
      if (window.usedPercent === most && (window.resetsAt === null || window.resetsAt > now)) return { usedPercent: most, resetsAt: window.resetsAt };
    }
  }
  return { usedPercent: most, resetsAt: null };
}

/** Null for an agent that no coding CLI answers. */
export async function agentLimits(source: LimitsSource, agent: LoadedAgent, now: number): Promise<AgentCliLimits | null> {
  const external = agent.config.external;
  const row = external ? source.row(external.cli) : undefined;
  if (!external || !row) return null;
  const model = external.model ?? OWN_MODEL;
  const list = accountsOf(external);
  const account = source.rotation.accountOf(agent.config.id) ?? list[0]!;
  const accounts = await Promise.all(
    list.map(async (name) => {
      const { seen, agents } = await source.useOf(row, name, [agent]);
      // Where each agent signs in by itself, this agent's own sign-in is the account's use for it.
      const own = seen ?? agents?.find((one) => one.id === agent.config.id)?.seen ?? null;
      // At a limit for its model now, or of every model: its own mark, a refusal or a window read used up.
      const mark = source.rotation.limited(row.id, name, model);
      return {
        name,
        use: own?.use ?? null,
        at: own?.at ?? null,
        ...(own?.said ? { said: true } : {}),
        fullest: mostFor(own?.use ?? null, model, now),
        freeAt: mark ? mark.until : null,
      };
    }),
  );
  const on = accounts.find((one) => one.name === account) ?? accounts[0]!;
  return { cli: row.id, cliName: row.name, account: on.name, fullest: fullestWindow(on.use, model, now), accounts };
}
