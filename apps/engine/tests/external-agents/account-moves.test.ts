/**
 * One turn taken through its agent's accounts (`account-moves.ts`), apart from any CLI: how often it is attempted, and
 * which account each refusal is asked of. What a real move is made of is in `account-move-while-busy.test.ts`.
 */

import { describe, expect, test } from "bun:test";
import type { CliRow, CliUse } from "@nouride/acp";
import { AccountMoves, GO_ON } from "@/modules/external-agents/account-moves.ts";
import { AccountRotation } from "@/modules/external-agents/rotation.ts";
import type { RunnerHost } from "@/modules/external-agents/runner.ts";
import { TurnSoFar } from "@/modules/external-agents/turn-so-far.ts";
import type { TurnRequest, TurnResult } from "@/modules/llm/executor/types.ts";
import type { LoadedAgent } from "@nouride/shared";
import { refusal } from "./fixtures/refusal.ts";

const MESSAGE = { role: "user", content: "push the fix" } as const;
const AGENT = { config: { id: "coder", displayName: "Coder", external: { cli: "fake", profile: "first", accounts: ["first", "second"] } } } as unknown as LoadedAgent;

/** A turn refused on each account it is attempted on, whose host says to move each time: nine times, so that a turn that counts nothing ends too. */
function refusedEverywhere() {
  const attempted: string[] = [];
  const asked: string[] = [];
  const host = {
    row: () => ({ id: "fake", name: "Fake CLI" }),
    rotation: { refused: (_row: unknown, _agent: unknown, account: string) => (asked.push(account) < 9 ? "moved" : null), early: () => null },
  } as unknown as RunnerHost;
  const moves = new AccountMoves(AGENT, host, "default", new TurnSoFar(MESSAGE), { note: () => {}, post: async () => true });
  const run = (req: Partial<TurnRequest> = {}) =>
    moves.run(req as TurnRequest, async (ran) => {
      ran.account = `account ${attempted.push("again")}`;
      throw new Error("refused");
    });
  return { run, attempted, asked };
}

describe("what a turn sends on its next account", () => {
  test("after a step it is told to go on, with what its CLI did not take; the conversation keeps the person's messages, in one list", async () => {
    const host = { row: () => ({ id: "fake", name: "Fake CLI" }), rotation: { refused: () => "moved", early: () => null } } as unknown as RunnerHost;
    const so = new TurnSoFar(MESSAGE);
    const moves = new AccountMoves(AGENT, host, "default", so, { note: () => {}, post: async () => true });
    const sends: unknown[] = [];
    await moves.run({ userMessage: MESSAGE } as unknown as TurnRequest, async (ran) => {
      sends.push(ran.sends.content);
      if (sends.length === 2) return { text: "" } as TurnResult;
      Object.assign(ran, { account: "first", worked: true, left: { role: "user", content: "and the totals" } });
      throw new Error("refused");
    });
    expect(sends).toEqual(["push the fix", `${GO_ON}\n\nand the totals`]);
    expect(so.messages.map((message) => message.content)).toEqual(["push the fix", "and the totals"]);
  });
});

describe("a limit, where its refusal says no end", () => {
  const ROW = { id: "fake", name: "Fake CLI", limit: { key: "errorKind", value: "rate_limit", resets: "resetsAt" } } as CliRow;
  const IN_TWO_HOURS = Date.now() + 2 * 3_600_000 + 60_000;
  const window = (usedPercent: number): CliUse => ({ limits: [{ id: "plan", label: "Plan", windows: [{ usedPercent, minutes: 300, resetsAt: IN_TWO_HOURS }] }], creditsLeft: false });

  /** What the chat is told by a turn refused on the first account and answered on the second, and which accounts' use was asked for that. */
  async function told(data: object, use: CliUse | null) {
    const notes: string[] = [];
    const asked: string[] = [];
    const rotation = new AccountRotation({ usable: () => true });
    const host = { row: () => ROW, rotation, useNow: async (_row: CliRow, account: string) => (asked.push(account), use) } as unknown as RunnerHost;
    const moves = new AccountMoves(AGENT, host, "default", new TurnSoFar(MESSAGE), { note: (words) => void notes.push(words), post: async () => true });
    const refused = await refusal(ROW, -32603, "Internal error: You have hit your limit.", data);
    await moves.run({ userMessage: MESSAGE } as unknown as TurnRequest, async (ran) => {
      ran.account = rotation.accountFor(ROW, { id: "coder", name: "Coder", external: AGENT.config.external! }, "default");
      moves.goesOn(ran.account);
      if (ran.account === "first") throw refused;
      return { text: "" } as TurnResult;
    });
    return { notes, asked };
  }

  test("is asked of the account's maker, before the chat is told: it ends as the window that is used up does", async () => {
    expect(await told({ errorKind: "rate_limit" }, window(100))).toEqual({ notes: ["Account first reached its limit: for about 2 hours more. Coder goes on with second."], asked: ["first"] });
  });

  test("where that says nothing of it either, it is a limit all the same, its end not known", async () => {
    for (const use of [null, window(60)]) expect(await told({ errorKind: "rate_limit" }, use)).toEqual({ notes: ["Account first reached its limit: it did not say until when. Coder goes on with second."], asked: ["first"] });
  });

  test("one that says its end is asked of nobody", async () => {
    expect(await told({ errorKind: "rate_limit", resetsAt: IN_TWO_HOURS / 1000 }, window(100))).toEqual({ notes: ["Account first reached its limit: for about 2 hours more. Coder goes on with second."], asked: [] });
  });
});

describe("where the next account's CLI does not start", () => {
  /** What the chat was told by a turn that never has a CLI on its next account, having left the first early or at its limit. */
  async function told(left: "early" | "at its limit"): Promise<string[]> {
    const notes: string[] = [];
    const early = left === "early" ? { account: "first", words: "near a limit" } : null;
    const host = { row: () => ({ id: "fake", name: "Fake CLI" }), rotation: { refused: () => "at its limit", early: () => early } } as unknown as RunnerHost;
    const moves = new AccountMoves(AGENT, host, "default", new TurnSoFar(MESSAGE), { note: (words) => void notes.push(words), post: async () => true });
    let attempts = 0;
    const turn = moves.run({ userMessage: MESSAGE } as unknown as TurnRequest, async (ran) => {
      if (!early && ++attempts === 1) ran.account = "first";
      throw new Error("did not start");
    });
    await expect(turn).rejects.toThrow("did not start");
    return notes;
  }

  test("the chat is told of the limit that sent the turn there, and nothing of a move that was only to be early", async () => {
    expect(await told("at its limit")).toEqual(["at its limit"]);
    expect(await told("early")).toEqual([]);
  });
});

describe("a turn whose message is refused wherever it is sent", () => {
  test("ends at the agent's accounts, though its host says to move each time; and each refusal is asked of the account it came from", async () => {
    // The marks end the moves by themselves; the count is what holds if they ever did not.
    const { run, attempted, asked } = refusedEverywhere();
    await expect(run()).rejects.toThrow("refused");
    expect(attempted).toHaveLength(3);
    expect(asked).toEqual(["account 1", "account 2"]);
  });

  test("is not moved to go on where a person has stopped it", async () => {
    const { run, attempted, asked } = refusedEverywhere();
    await expect(run({ signal: AbortSignal.abort() })).rejects.toThrow("refused");
    expect(attempted).toHaveLength(1);
    expect(asked).toEqual([]);
  });
});
