/**
 * One turn taken through its agent's accounts (`account-moves.ts`), apart from any CLI: how often it is attempted, and
 * which account each refusal is asked of. What a real move is made of is in `account-move-while-busy.test.ts`.
 */

import { describe, expect, test } from "bun:test";
import { AccountMoves } from "@/modules/external-agents/account-moves.ts";
import type { RunnerHost } from "@/modules/external-agents/runner.ts";
import type { TurnRequest } from "@/modules/llm/executor/types.ts";
import type { LoadedAgent } from "@nouride/shared";

const AGENT = { config: { id: "coder", displayName: "Coder", external: { cli: "fake", profile: "first", accounts: ["first", "second"] } } } as unknown as LoadedAgent;

/** A turn refused on each account it is attempted on, whose host says to move each time: nine times, so that a turn that counts nothing ends too. */
function refusedEverywhere() {
  const attempted: string[] = [];
  const asked: string[] = [];
  const host = {
    row: () => ({ id: "fake", name: "Fake CLI" }),
    rotation: { refused: (_row: unknown, _agent: unknown, account: string) => (asked.push(account) < 9 ? "moved" : null), early: () => null },
  } as unknown as RunnerHost;
  const moves = new AccountMoves(AGENT, host, "default", { note: () => {}, post: async () => true });
  const run = (req: Partial<TurnRequest> = {}) =>
    moves.run(req as TurnRequest, async (_req, ran) => {
      ran.account = `account ${attempted.push("again")}`;
      throw new Error("refused");
    });
  return { run, attempted, asked };
}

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
