/**
 * A coding CLI that says a spent account as its answer (`CliRow.spentAsAnswer`, Antigravity's): the prompt ends as any,
 * with its maker's sentence for its words, and the account's use is what tells. The turn goes on with the agent's next
 * account then, and nothing more is asked of the one it leaves: what waited there was answered with the same sentence.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { ChatMessage } from "@nouride/shared";
import { withoutReminders } from "@/modules/llm/executor/reminders.ts";
import type { TurnRequest } from "@/modules/llm/executor/types.ts";
import { eventually } from "../wait.ts";
import { setup, stopAll } from "./fixtures/two-accounts.ts";

afterEach(stopAll);

describe("a CLI that says a spent account as its answer", () => {
  const MOVED = "_Account first reached its limit: for about 60 minutes more. Coder goes on with second._\n\n";
  const kept = (messages: ChatMessage[]) => messages.flatMap((message) => (message.role === "user" ? [withoutReminders(message).content] : []));

  /** A message at work on the first account, near the end of its limit: used up by then, the agent would not be sent there at all. */
  async function atWork(options: Parameters<typeof setup>[0] = {}, request: Partial<TurnRequest> = {}) {
    let asked = 0;
    let share: number | Promise<number> = 95;
    const used = { get first() { return (asked += 1), share; } };
    const run = setup({ limited: "", used, ...options });
    const here = run.chat("1");
    const turn = here.send("HOLD:one", request);
    await eventually(() => here.read().includes("On it.") && asked > 0, 4_000, "the prompt at work, and the use read beside it");
    /** From here on, that much of it is used. */
    const uses = (now: number | Promise<number>) => void (share = now);
    return { ...run, here, turn, uses, asked: () => asked };
  }

  test("the message goes to the next account; and one that waited is asked there after it, not on the spent one", async () => {
    const waiting = ["HOLD:two"];
    const { turn, uses, open, sent } = await atWork({}, { steer: () => (waiting.length > 0 ? { role: "user", content: waiting.shift()! } : null) });
    uses(100);
    open("two");
    open("one");
    const done = await turn;
    expect([sent("HOLD:one"), sent("HOLD:two")]).toEqual([["tok-first prompt p1s1", "tok-second prompt p1s1"], ["tok-second prompt p1s1"]]);
    // The answer on the spent account is its maker's sentence, taken back.
    expect(done.text).toBe(`${MOVED}On it.Held: one\n\nOn it.Held: two`);
    expect(kept(done.turnMessages)).toEqual(["HOLD:one", "HOLD:two"]);
  });

  test("one that came while it worked, and that its CLI did not take, goes along with the message", async () => {
    const waiting: string[] = [];
    let poke = () => {};
    const { turn, uses, open, sent, opened, service } = await atWork(
      { env: { FAKE_MODE: "steer", FAKE_STEER: "promptRequired" } },
      { steer: () => (waiting.length > 0 ? { role: "user", content: waiting.shift()! } : null), steerListen: (listener) => ((poke = listener), () => {}) },
    );
    waiting.push("and the totals");
    poke();
    await eventually(() => service.processes.running("coder")[0]!.cli.stderrTail.includes("steer:and the totals"), 4_000, "the message sent into it");
    uses(100);
    open("one");
    const done = await turn;
    expect(sent("HOLD:one")).toEqual(["tok-first prompt p1s1", "tok-second prompt p1s1"]);
    expect(opened("and the totals")).toEqual([expect.stringContaining("HOLD:one\n\nand the totals")]);
    expect(kept(done.turnMessages)).toEqual(["HOLD:one", "and the totals"]);
  });

  test("stopped by the person while the use is asked, the turn ends there, and goes on nowhere", async () => {
    const stop = new AbortController();
    const { turn, uses, open, asked, starts } = await atWork({}, { signal: stop.signal });
    let says!: (percent: number) => void;
    uses(new Promise<number>((resolve) => (says = resolve)));
    const before = asked();
    open("one");
    await eventually(() => asked() > before, 4_000, "the use asked");
    stop.abort();
    says(100);
    expect((await turn).text).toBe("On it.Held: one");
    expect(starts()).toEqual(["tok-first"]);
  });

  test("a prompt the person stopped is asked nothing for", async () => {
    const stop = new AbortController();
    const { turn, asked } = await atWork({ env: { FAKE_MODE: "slow", FAKE_GATES: "" } }, { signal: stop.signal });
    const before = asked();
    stop.abort();
    await turn;
    expect(asked()).toBe(before);
  });
});
