/**
 * The limits a coding-CLI agent's chat shows in its header (`agent-limits.ts`): asked for after a turn refused at a
 * limit was the first a person heard of one. The ring is the account the agent answers with now; pressed, that
 * account's windows and the accounts it goes on with, in order.
 *
 * Each case is a way the ring would mislead: another account's use, a window of another model counted, a full account
 * shown as free, an agent on its own sign-in shown nothing, a ring on an agent no coding CLI answers.
 */

import { describe, expect, test } from "bun:test";
import type { CliRow, CliUse } from "@nouride/acp";
import type { LoadedAgent } from "@nouride/shared";
import type { UseSeen } from "@/modules/external-agents/account-use.ts";
import { agentLimits, type LimitsSource } from "@/modules/external-agents/agent-limits.ts";
import { AccountRotation, type LimitMark } from "@/modules/external-agents/rotation.ts";

const NOW = Date.parse("2026-12-14T13:00:00Z");
const HOUR = 60 * 60_000;
const ROW = { id: "claude-code", name: "Claude Code" } as CliRow;

/** A window's length by its id, as the makers name them: five hours, else a week. */
const lengthOf = (id: string) => (id.startsWith("five_hour") ? 300 : 10_080);
const use = (windows: { id: string; used: number; resetsAt: number | null; models?: string[] }[]): CliUse => ({
  limits: windows.map((one) => ({ id: one.id, label: one.id, ...(one.models ? { models: one.models } : {}), windows: [{ usedPercent: one.used, minutes: lengthOf(one.id), resetsAt: one.resetsAt }] })),
});

const agent = (external: Record<string, unknown> | undefined, id = "nix") => ({ config: { id, name: "Nix", ...(external ? { external } : {}) } }) as unknown as LoadedAgent;

function source(o: { uses: Record<string, UseSeen | null>; on?: string; kept?: Record<string, LimitMark>; own?: Record<string, UseSeen>; runsOn?: string }): LimitsSource {
  const rotation = new AccountRotation({ file: { load: () => o.kept ?? {}, save: () => undefined }, usable: () => true, now: () => NOW });
  if (o.on) rotation.started("nix", o.on);
  return {
    row: (id) => (id === ROW.id ? ROW : undefined),
    useOf: async (_row, account, agents) =>
      o.own?.[account] ? { seen: null, agents: agents.map((one) => ({ id: one.config.id, seen: o.own![account]! })) } : { seen: o.uses[account] ?? null },
    rotation,
    models: { runsOn: () => o.runsOn ?? null },
  };
}

describe("the ring and what it opens", () => {
  test("the account it answers with now, its shown window for its model, and every account in the order it moves through them", async () => {
    const team = use([
      { id: "five_hour", used: 62, resetsAt: NOW + 2 * HOUR },
      { id: "seven_day", used: 31, resetsAt: NOW + 72 * HOUR },
      // Another model's weekly window, fuller, is not this agent's: it shows in the list, not in the ring.
      { id: "seven_day_fable", used: 97, resetsAt: NOW + 72 * HOUR, models: ["fable"] },
    ]);
    const seen = await agentLimits(
      source({ uses: { rina: { use: use([{ id: "five_hour", used: 100, resetsAt: NOW + HOUR }]), at: NOW - 60_000 }, team: { use: team, at: NOW - 120_000, said: true }, spare: null }, on: "team" }),
      agent({ cli: "claude-code", profile: "rina", accounts: ["rina", "team", "spare"], model: "opus" }),
      NOW,
    );
    expect(seen).toMatchObject({ cli: "claude-code", cliName: "Claude Code", account: "team", shown: { usedPercent: 62, resetsAt: NOW + 2 * HOUR } });
    expect(seen!.accounts.map((one) => [one.name, one.share, one.at, one.said ?? false])).toEqual([
      ["rina", 100, NOW - 60_000, false],
      ["team", 62, NOW - 120_000, true],
      ["spare", 0, null, false],
    ]);
    expect(seen!.accounts[1]!.use).toEqual(team);
  });

  test("an account's own limits hold for every model; a model's own only for the model its session runs on", async () => {
    // Claude Code's weekly Fable limit, and an Antigravity group named by its models: an agent on another model, or on
    // one not known yet, is not held by them.
    const claude = use([
      { id: "five_hour", used: 20, resetsAt: NOW + HOUR },
      { id: "seven_day_fable", used: 100, resetsAt: NOW + 72 * HOUR, models: ["fable"] },
    ]);
    const on = async (runsOn?: string) => (await agentLimits(source({ uses: { default: { use: claude, at: NOW } }, ...(runsOn ? { runsOn } : {}) }), agent({ cli: "claude-code", profile: "default" }), NOW))!;
    expect((await on("claude-sonnet-5-5")).shown).toEqual({ usedPercent: 20, resetsAt: NOW + HOUR });
    expect((await on()).shown).toEqual({ usedPercent: 20, resetsAt: NOW + HOUR });
    // On Fable, as Claude Code names it, the week of Fable used up is what holds the agent back.
    expect((await on("fable")).shown).toEqual({ usedPercent: 100, resetsAt: NOW + 72 * HOUR });
    expect((await on("fable")).accounts[0]!.share).toBe(100);

    const group = use([{ id: "gemini-weekly", used: 25, resetsAt: NOW + 120 * HOUR, models: ["Gemini 4 Hydrogen", "Gemini 4 Flash"] }]);
    const gemini = async (runsOn?: string) => (await agentLimits(source({ uses: { default: { use: group, at: NOW } }, ...(runsOn ? { runsOn } : {}) }), agent({ cli: "claude-code", profile: "default" }), NOW))!;
    expect((await gemini("gemini-4-hydrogen")).shown).toEqual({ usedPercent: 25, resetsAt: NOW + 120 * HOUR });
    // Its model not known yet and nothing of the account's own: nothing to show, rather than a 0% that is not so.
    expect((await gemini()).shown).toBeNull();
  });

  test("the ring shows the shortest window, five hours where there is one, else the week; a longer one used up instead", async () => {
    const shown = async (windows: Parameters<typeof use>[0]) => (await agentLimits(source({ uses: { default: { use: use(windows), at: NOW } } }), agent({ cli: "claude-code" }), NOW))!.shown;
    expect(await shown([{ id: "five_hour", used: 30, resetsAt: NOW + HOUR }, { id: "seven_day", used: 90, resetsAt: NOW + 72 * HOUR }])).toEqual({ usedPercent: 30, resetsAt: NOW + HOUR });
    expect(await shown([{ id: "seven_day", used: 45, resetsAt: NOW + 72 * HOUR }])).toEqual({ usedPercent: 45, resetsAt: NOW + 72 * HOUR });
    expect(await shown([{ id: "five_hour", used: 30, resetsAt: NOW + HOUR }, { id: "seven_day", used: 100, resetsAt: NOW + 72 * HOUR }])).toEqual({ usedPercent: 100, resetsAt: NOW + 72 * HOUR });
    // Five hours past the time they started again are empty until read again, and still the window shown: the week's
    // 16% stood in the ring for them once.
    expect(await shown([{ id: "five_hour", used: 51, resetsAt: NOW - 60_000 }, { id: "seven_day", used: 16, resetsAt: NOW + 72 * HOUR }])).toEqual({ usedPercent: 0, resetsAt: null });
    // A week used up that has started again holds the agent back no more.
    expect(await shown([{ id: "five_hour", used: 30, resetsAt: NOW + HOUR }, { id: "seven_day", used: 100, resetsAt: NOW - 60_000 }])).toEqual({ usedPercent: 30, resetsAt: NOW + HOUR });
  });

  test("before its first start, the first of its list; an account at a limit says when it is free, one near a limit does not", async () => {
    const kept = { "claude-code|work|**": { until: NOW + 3 * HOUR, known: true }, "claude-code|rina|*": { until: NOW + HOUR, known: true, near: 0.9 } } as Record<string, LimitMark>;
    const seen = await agentLimits(source({ uses: {}, kept }), agent({ cli: "claude-code", accounts: ["rina", "work"] }), NOW);
    expect(seen!.account).toBe("rina");
    expect(seen!.shown).toBeNull();
    expect(seen!.accounts.map((one) => [one.name, one.freeAt])).toEqual([["rina", null], ["work", NOW + 3 * HOUR]]);
  });

  test("an agent on its own sign-in is shown its own use; an agent no coding CLI answers has no ring", async () => {
    const own = { use: use([{ id: "five_hour", used: 40, resetsAt: NOW + HOUR }]), at: NOW };
    const seen = await agentLimits(source({ uses: {}, own: { default: own } }), agent({ cli: "claude-code" }), NOW);
    expect([seen!.account, seen!.shown]).toEqual(["default", { usedPercent: 40, resetsAt: NOW + HOUR }]);
    expect(await agentLimits(source({ uses: {} }), agent(undefined), NOW)).toBeNull();
    expect(await agentLimits(source({ uses: {} }), agent({ cli: "no-such-cli" }), NOW)).toBeNull();
  });
});
