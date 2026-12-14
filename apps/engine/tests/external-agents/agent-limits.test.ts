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

const use = (windows: { id: string; used: number; resetsAt: number | null; models?: string[] }[]): CliUse => ({
  limits: windows.map((one) => ({ id: one.id, label: one.id, ...(one.models ? { models: one.models } : {}), windows: [{ usedPercent: one.used, minutes: 300, resetsAt: one.resetsAt }] })),
});

const agent = (external: Record<string, unknown> | undefined, id = "nix") => ({ config: { id, name: "Nix", ...(external ? { external } : {}) } }) as unknown as LoadedAgent;

function source(o: { uses: Record<string, UseSeen | null>; on?: string; kept?: Record<string, LimitMark>; own?: Record<string, UseSeen> }): LimitsSource {
  const rotation = new AccountRotation({ file: { load: () => o.kept ?? {}, save: () => undefined }, usable: () => true, now: () => NOW });
  if (o.on) rotation.started("nix", o.on);
  return {
    row: (id) => (id === ROW.id ? ROW : undefined),
    useOf: async (_row, account, agents) =>
      o.own?.[account] ? { seen: null, agents: agents.map((one) => ({ id: one.config.id, seen: o.own![account]! })) } : { seen: o.uses[account] ?? null },
    rotation,
  };
}

describe("the ring and what it opens", () => {
  test("the account it answers with now, its fullest window for its model, and every account in the order it moves through them", async () => {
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
    expect(seen).toMatchObject({ cli: "claude-code", cliName: "Claude Code", account: "team", fullest: { usedPercent: 62, resetsAt: NOW + 2 * HOUR } });
    expect(seen!.accounts.map((one) => [one.name, one.fullest, one.at, one.said ?? false])).toEqual([
      ["rina", 100, NOW - 60_000, false],
      ["team", 62, NOW - 120_000, true],
      ["spare", 0, null, false],
    ]);
    expect(seen!.accounts[1]!.use).toEqual(team);
  });

  test("an agent that names no model answers with its CLI's own: every window holds for it, a model's group too", async () => {
    // Antigravity's groups are named by their models ("Gemini Models"); an agent on the CLI's own model names none.
    const group = use([{ id: "gemini-weekly", used: 25, resetsAt: NOW + 120 * HOUR, models: ["Gemini Models"] }]);
    const seen = await agentLimits(source({ uses: { default: { use: group, at: NOW } } }), agent({ cli: "claude-code", profile: "default" }), NOW);
    expect(seen!.fullest).toEqual({ usedPercent: 25, resetsAt: NOW + 120 * HOUR });
    expect(seen!.accounts[0]!.fullest).toBe(25);
  });

  test("before its first start, the first of its list; an account at a limit says when it is free, one near a limit does not", async () => {
    const kept = { "claude-code|work|**": { until: NOW + 3 * HOUR, known: true }, "claude-code|rina|*": { until: NOW + HOUR, known: true, near: 0.9 } } as Record<string, LimitMark>;
    const seen = await agentLimits(source({ uses: {}, kept }), agent({ cli: "claude-code", accounts: ["rina", "work"] }), NOW);
    expect(seen!.account).toBe("rina");
    expect(seen!.fullest).toBeNull();
    expect(seen!.accounts.map((one) => [one.name, one.freeAt])).toEqual([["rina", null], ["work", NOW + 3 * HOUR]]);
  });

  test("an agent on its own sign-in is shown its own use; an agent no coding CLI answers has no ring", async () => {
    const own = { use: use([{ id: "five_hour", used: 40, resetsAt: NOW + HOUR }]), at: NOW };
    const seen = await agentLimits(source({ uses: {}, own: { default: own } }), agent({ cli: "claude-code" }), NOW);
    expect([seen!.account, seen!.fullest]).toEqual(["default", { usedPercent: 40, resetsAt: NOW + HOUR }]);
    expect(await agentLimits(source({ uses: {} }), agent(undefined), NOW)).toBeNull();
    expect(await agentLimits(source({ uses: {} }), agent({ cli: "no-such-cli" }), NOW)).toBeNull();
  });
});
