/**
 * An agent moved to its next account, on a CLI whose account is files in the agent's folder: it has one account at a time
 * there, so no second process can run on the next. A message refused for a limit waits while anything of the agent's is at
 * work in the one there is, and its chat is told for what; before, it was sent back to the spent account until its moves
 * were used up, and failed.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { NourideError } from "@nouride/shared";
import { waitedFor, type CommandLeft } from "@/modules/external-agents/left-running.ts";
import { TELL_WHAT_CAME } from "@/modules/external-agents/moved-sessions.ts";
import type { TurnRequest } from "@/modules/llm/executor/types.ts";
import { eventually } from "../wait.ts";
import { CLOCK } from "./fixtures/clock.ts";
import { ENDED, SAID, SAID_IN_TWO, setup, stopAll } from "./fixtures/two-accounts.ts";

afterEach(stopAll);

describe("a CLI whose account is a sign-in in the agent's folder", () => {
  const held = (what: string) => `Account first reached its limit: it did not say until when. Coder moves to its next account once ${what} done: Fake CLI runs on one account at a time.`;
  const WAITS = `_${held("its other work is")} This message waits until then._`;
  const told = (one: { read(): string }) => eventually(() => one.read().includes("This message waits until then."), 4_000, "the chat told what it waits for");

  test("the refused message waits for the process to be free, its chat told for what at once, and goes on with the next account", async () => {
    const { chat, open, sent, starts, did } = setup({ files: true });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    // A chat app shows nothing of a turn but that it works: the line is a message of its own there, before the answer.
    const posts: string[] = [];
    const moving = chat("2", posts).send("push the fix");
    await eventually(() => posts.length > 0, 4_000, "the chat told what it waits for");
    expect(posts).toEqual([WAITS]);
    // Not sent again to the account at its limit, and no second process while the first is at work.
    expect(sent("push the fix")).toEqual(["tok-first prompt p1s2"]);
    expect(starts()).toEqual(["tok-first"]);
    open("build");
    expect((await working).text).toBe("On it.Held: build");
    const moved = await moving;
    expect(moved.text).toStartWith("_Coder goes on with second._\n\n");
    expect(moved.text).toEndWith(`Mira: push the fix\n\n${CLOCK}`);
    // Said once: the answer does not say it again, and the turn's record holds all of it.
    expect(moved.told).toStartWith(`${WAITS}\n\n_Coder goes on with second._\n\n`);
    expect(moved.told).toEndWith(moved.text.slice(moved.text.indexOf("Done:")));
    expect(sent("push the fix")).toEqual(["tok-first prompt p1s2", "tok-second prompt p1s2"]);
    expect(starts()).toEqual(["tok-first", "tok-second"]);
    expect(did()).toContain("tok-first exited");
  });

  test("what it waits for is named: a command its own conversation left running; to another conversation that is other work, its line not told", async () => {
    const { chat, open, sent, service, said, looked, waits } = setup({ files: true });
    await chat("1").send("LEAVES:download");
    const line = service.leftNow("coder")[0]!.line.slice(0, 40);
    // Not a chat app's turn: the line is in the turn as it is written, and opens its answer.
    const other = chat("2");
    const moving = other.send("push the fix");
    await told(other);
    expect(other.read()).toBe(`You have hit your limit.\n\n${WAITS}\n\n`);
    // One that comes meanwhile waits too, never sent to be refused; and two that wait are not each other's work.
    const here = chat("1");
    const waiting = here.send("and the tests");
    await told(here);
    expect(here.read()).toStartWith(`_Account first reached its limit: it did not say until when. Coder moves to its next account once what it left running here (\`${line}`);
    expect(here.read()).toEndWith("`) is done: Fake CLI runs on one account at a time. This message waits until then._\n\n");
    expect(sent("and the tests")).toEqual([]);
    open("download");
    await eventually(() => said("p1s1"), 4_000, "the command said to have ended");
    await looked();
    waits(31_000);
    const answers = await Promise.all([moving, waiting]);
    expect(answers.map((answer) => answer.text.split("_\n\n").slice(0, 2).map((note) => note.split(" ").slice(0, 4).join(" ")))).toEqual([["_Account first reached its", "_Coder goes on with"], ["_Account first reached its", "_Coder goes on with"]]);
    expect(sent("and the tests").map((where) => where.split(" ")[0])).toEqual(["tok-second"]);
  });

  test("beside other work, a conversation at work or a command left running in one, both are said", async () => {
    for (const work of ["HOLD:build", "LEAVES:upload"]) {
      const { chat, open } = setup({ files: true });
      await chat("1").send("LEAVES:download");
      const beside = chat("2");
      const working = beside.send(work);
      await eventually(() => /On it\.|Left: upload/.test(beside.read()), 4_000, "the other conversation's work begun");
      const stop = new AbortController();
      const here = chat("1");
      const moving = here.send("push the fix", { signal: stop.signal });
      await told(here);
      expect(here.read()).toContain("once its other work and what it left running here (`");
      expect(here.read()).toContain("`) are done: ");
      stop.abort();
      open("build");
      await Promise.all([moving, working]);
    }
  });

  test("three lines are named at most, each cut short, and none left in the same chat's id on another connection, or by who cannot be told", () => {
    const here = { gatewayId: "telegram:coder", chatId: "1" };
    const left = (line: string, place: Partial<CommandLeft> = { place: { agentId: "coder", ...here } }): CommandLeft => ({ agentId: "coder", cli: "Fake CLI", group: 1, startedAt: null, line, ...place });
    expect(waitedFor([left("bun test"), left("x".repeat(100))], false, here)).toBe(`what it left running here (\`bun test\`, \`${"x".repeat(79)}…\`) is done`);
    expect(waitedFor(["a", "b", "c", "d"].map((line) => left(line)), false, here)).toBe("what it left running here (`a`, `b`, `c`, …) is done");
    const others = [left("deploy", { place: { agentId: "coder", gatewayId: "discord:coder", chatId: "1" } }), left("deploy", {})];
    for (const one of others) expect([waitedFor([one], false, here), waitedFor([one], false, {})]).toEqual(["its other work is done", "its other work is done"]);
  });

  test("a command that has ended is waited for until its CLI has said all that came of it, by a message that comes only then too; its own conversation is told that", async () => {
    const { chat, open, ran, quiet, sent, opened, looked, waits, woken } = setup({ files: true });
    await chat("1").send("LEAVES:download");
    const other = chat("2");
    const moving = other.send("push the fix");
    await told(other);
    waits(31_000);
    open("download", "quiet");
    await eventually(() => ran("download") && quiet(), 4_000, "the command ended, and nothing at work");
    await looked();
    const late = chat("3");
    const waiting = late.send("and the tests");
    await told(late);
    expect(late.read()).toBe(`${WAITS}\n\n`);
    await looked();
    open("download.says", "reads");
    await eventually(() => woken.length > 0, 4_000, "the chat woken for the first of it");
    await looked();
    expect([...sent("push the fix"), ...sent("and the tests")]).toEqual(["tok-first prompt p1s2"]);
    open("download.read");
    await chat("1").woken();
    expect(opened(TELL_WHAT_CAME).map((prompt) => prompt.startsWith(SAID_IN_TWO))).toEqual([true]);
    await Promise.all([moving, waiting]);
    expect(sent("push the fix")).toEqual(["tok-first prompt p1s2", "tok-second prompt p1s2"]);
  });

  test("not for longer than half a minute of quiet, as the turn its chat was woken for may be waiting too: that conversation is told in its next message", async () => {
    const { chat, open, opened, looked, waits, said, sent, woken } = setup({ files: true });
    await chat("1").send("LEAVES:download");
    const other = chat("2");
    const moving = other.send("push the fix");
    await told(other);
    open("download");
    await eventually(() => said("p1s1"), 4_000, "all of it said");
    expect(woken).toEqual(["1"]);
    await looked();
    waits(31_000);
    await moving;
    expect(sent("push the fix")).toEqual(["tok-first prompt p1s2", "tok-second prompt p1s2"]);
    // It left nothing running itself, and is told of nothing.
    expect(opened("push the fix")[1]).not.toContain("before your account changed");
    await chat("1").send("and the tests");
    expect(opened("and the tests")[0]).toStartWith(SAID);
    await chat("1").send("and the docs");
    expect(opened("and the docs")[0]).not.toContain(ENDED);
  });

  test("what its CLI says meanwhile of a command the message's own conversation left is told in that message, not said as the first of its answer", async () => {
    const { chat, open, opened, looked, waits, said } = setup({ files: true });
    const here = chat("1");
    await here.send("LEAVES:download");
    const moving = here.send("push the fix");
    await told(here);
    open("download");
    await eventually(() => said("p1s1"), 4_000, "all of it said");
    await looked();
    waits(31_000);
    const answer = (await moving).text;
    expect(answer.slice(answer.indexOf("_Coder goes on"))).toStartWith("_Coder goes on with second._\n\nDone:");
    expect(opened("push the fix")[1]).toStartWith(SAID);
    expect(await here.woken()).toMatchObject({ text: "", iterations: 0 });
  });

  test("a limit that ends while it waits is waited for no longer: the message goes where it was, with no word of a move", async () => {
    const { chat, open, sent, starts, waits, audits } = setup({ files: true, limited: "" });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    const other = chat("2");
    open("push", "tok-first");
    const moving = other.send("HOLD:push");
    await eventually(() => other.read().includes(WAITS), 4_000, "the chat told what it waits for");
    open("push");
    waits(61 * 60_000);
    expect((await moving).text).toBe(`${WAITS}\n\nOn it.Held: push`);
    expect(sent("HOLD:push")).toEqual(["tok-first prompt p1s2", "tok-first prompt p1s2"]);
    expect(starts()).toEqual(["tok-first"]);
    expect(audits.map((one) => one.action)).toEqual(["cli_account_limited"]);
    open("build");
    await working;
  });

  test("near its limit only, with an agent that moves on before it: the message goes where it is, with nothing waited for and no word of a move", async () => {
    const { chat, open, sent } = setup({ files: true, limited: "", env: { FAKE_USE: JSON.stringify({ "tok-first": 0.93 }) }, external: { moveAt: 90 } });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    await chat("2").send("push the fix");
    expect((await chat("2").send("and the tests")).text).not.toContain("Account");
    expect(sent("and the tests")).toEqual(["tok-first prompt p1s2"]);
    open("build");
    await working;
    // Free to leave it, it does, before the limit.
    expect((await chat("2").send("and the docs")).text).toStartWith("_Account first has used 93% of a limit that starts again in about 60 minutes. Coder goes on with second._\n\n");
  });

  test("another agent's ask and a helper's turn are refused with the reason: what they would wait for may be waiting on them", async () => {
    const { chat, open, sent, service } = setup({ files: true });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    for (const [message, extra] of [["an ask", { asked: true }], ["a helper", { cliSession: "helper|1" }]] as const) {
      const failed = (await chat("2").send(message, extra as unknown as Partial<TurnRequest>).catch((err: unknown) => err)) as NourideError;
      expect(failed.message).toBe(held("its other work is"));
    }
    expect([...sent("an ask"), ...sent("a helper")]).toEqual(["tok-first prompt p1s2"]);
    // It can answer: only not on this account.
    expect(service.unavailable("coder")).toBeNull();
    open("build");
    await working;
  });

  test("stopped while it waits, by a person or its clock, the turn ends with no words of its own, and the one it waited for goes on", async () => {
    const { chat, open, sent } = setup({ files: true });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    const stop = new AbortController();
    const other = chat("2");
    const moving = other.send("push the fix", { signal: stop.signal });
    await eventually(() => other.read().includes(WAITS), 4_000, "the chat told what it waits for");
    stop.abort();
    // The daemon says why it ended: with the line as its answer, a turn its clock stopped read as one still waiting.
    expect((await moving).text).toBe("");
    expect(sent("push the fix")).toHaveLength(1);
    open("build");
    expect((await working).text).toBe("On it.Held: build");
  });

  test("stopped in the very look that finds it has to wait: its chat is told nothing", async () => {
    const { service, chat, open } = setup({ files: true });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    await chat("2").send("an ask", { asked: true }).catch(() => null);
    const stop = new AbortController();
    const accountFor = service.rotation.accountFor.bind(service.rotation);
    service.rotation.accountFor = (...asked) => (stop.abort(), accountFor(...asked));
    const other = chat("2");
    expect((await other.send("push the fix", { signal: stop.signal })).text).toBe("");
    expect(other.read()).toBe("");
    open("build");
    await working;
  });

  test("the same as its agent is stopped with it: no CLI is started for a turn that is over", async () => {
    const { service, chat, starts } = setup({ files: true });
    const long = chat("1");
    const working = long.send("HOLD:build").catch(() => null);
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    const stop = new AbortController();
    const other = chat("2");
    const moving = other.send("push the fix", { signal: stop.signal });
    await told(other);
    stop.abort();
    await service.stop("coder");
    expect((await moving).text).toBe("");
    await working;
    expect(starts()).toEqual(["tok-first"]);
  });

  test("its agent put to sleep while it waits: the message is not sent, and the turn is handed back as one cut short", async () => {
    const { chat, open, sent, starts } = setup({ files: true });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    let asleep = false;
    const other = chat("2");
    const moving = other.send("push the fix", { pause: () => asleep });
    await told(other);
    asleep = true;
    expect(await moving).toMatchObject({ text: "", paused: true });
    open("build");
    await working;
    expect(sent("push the fix")).toEqual(["tok-first prompt p1s2"]);
    expect(starts()).toEqual(["tok-first"]);
  });

  test("ended as it waits, a turn that had answered a message before keeps that answer, and the tokens it reported", async () => {
    const { chat, open } = setup({ files: true, limited: "", env: { FAKE_MODE: "usage" } });
    const long = chat("1");
    const working = long.send("HOLD:build");
    await eventually(() => long.read().includes("On it."), 4_000, "the long prompt at work");
    open("two", "tok-first");
    let asleep = false;
    const next = ["HOLD:two"];
    const other = chat("2");
    const moving = other.send("push the fix", { pause: () => asleep, steer: () => (next.length > 0 ? { role: "user", content: next.shift()! } : null) });
    await told(other);
    asleep = true;
    const ended = await moving;
    expect(ended.text).toContain("Done: ");
    expect([ended.paused, ended.iterations, ended.externalTokens]).toEqual([true, 1, 1234]);
    open("build");
    await working;
  });
});
