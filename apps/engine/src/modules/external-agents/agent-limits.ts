/**
 * The limits of the account a coding-CLI agent answers with now, as its chat's header shows them: a ring for the
 * shown window that holds for its model, and, pressed, that account's windows and the accounts it goes on with.
 *
 * Asked for in Telegram: a turn refused at a limit was the first a person heard of one. Read from what Nouride already
 * keeps (`account-use.ts`, at most every five minutes per account, or as the CLI said it while it worked) and from the
 * rotation's marks (`rotation.ts`); nothing here asks a maker more often than the Models page does.
 */

import type { AgentCliLimits } from "@nouride/wire";
import type { CliRow, CliUse } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import type { UseSeen } from "./account-use.ts";
import { accountsOf, namesModel, OWN_MODEL, type AccountRotation } from "./rotation.ts";

export interface LimitsSource {
  row(id: string): CliRow | undefined;
  useOf(row: CliRow, account: string, agents: readonly LoadedAgent[]): Promise<{ seen: UseSeen | null; agents?: { id: string; seen: UseSeen | null }[] }>;
  readonly rotation: Pick<AccountRotation, "accountOf" | "limited">;
  /** The model the agent's last session opened on, where its pack names none. */
  readonly models: { runsOn(agentId: string): string | null };
}

/**
 * The window the ring shows: the shortest that holds for `model` (five hours where there is one, else the week); a
 * longer one used up instead, since the agent cannot answer until it starts again. A window whose
 * length is not said counts as the longest. A window past the time it started again is empty until it is read again,
 * not gone: dropping it showed the week (16%) while the five hours had just begun again. Null where none holds: the
 * ring is not drawn.
 */
function shownWindow(use: CliUse | null, model: string, now: number): AgentCliLimits["shown"] {
  const windows = (use?.limits ?? [])
    .filter((limit) => holdsFor(limit, model))
    .flatMap((limit) => limit.windows)
    .map((window) => (window.resetsAt !== null && window.resetsAt <= now ? { ...window, usedPercent: 0, resetsAt: null } : window));
  const full = windows.find((window) => window.usedPercent >= 100);
  const shortest = [...windows].sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity))[0];
  const shown = full ?? shortest;
  return shown ? { usedPercent: shown.usedPercent, resetsAt: shown.resetsAt } : null;
}

/**
 * Whether a limit holds for `model`: an account's own (five hours, a week, a plan's credits) for every model, one a
 * model names (Claude's weekly Fable, an Antigravity group) only for that model. An agent whose model is not known
 * yet, neither named in its pack nor opened by a session, is held by the account's own alone.
 */
function holdsFor(limit: CliUse["limits"][number], model: string): boolean {
  return !limit.models?.length || limit.models.some((named) => named === model || namesModel(named, model));
}

/** Null for an agent that no coding CLI answers. */
export async function agentLimits(source: LimitsSource, agent: LoadedAgent, now: number): Promise<AgentCliLimits | null> {
  const external = agent.config.external;
  const row = external ? source.row(external.cli) : undefined;
  if (!external || !row) return null;
  const model = external.model ?? source.models.runsOn(agent.config.id) ?? OWN_MODEL;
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
        share: shownWindow(own?.use ?? null, model, now)?.usedPercent ?? 0,
        freeAt: mark ? mark.until : null,
      };
    }),
  );
  const on = accounts.find((one) => one.name === account) ?? accounts[0]!;
  return { cli: row.id, cliName: row.name, account: on.name, shown: shownWindow(on.use, model, now), accounts };
}
