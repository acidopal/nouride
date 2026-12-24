/**
 * A coding CLI goes on by itself once a command it left running has ended, and its chat is woken for what it says
 * (`own-words.ts`). On an account at its limit it is refused there, and all it says of the command is the limit's own
 * sentence: the chat was told that as the answer, though the agent had another account to go on with.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { GO_ON } from "@/modules/external-agents/account-moves.ts";
import { eventually } from "../wait.ts";
import { NOTE, setup, stopAll } from "./fixtures/two-accounts.ts";

afterEach(stopAll);

describe("a CLI refused for its account's limit as it goes on by itself", () => {
  const LIMIT = "You have hit your limit.";
  const MOVED = "_Account first reached its limit: for about 60 minutes more. Coder goes on with second._\n\n";
  const inAnHour = () => String(Math.floor(Date.now() / 1000) + 3_600);
  const ON_SECOND = "tok-second prompt p1s1";

  /** An agent whose first account is at its limit with nobody told so yet, and a command its chat left running there. */
  async function left(options: Parameters<typeof setup>[0] = {}) {
    const run = setup({ env: { FAKE_LIMIT_SAID: inAnHour() }, ...options });
    const here = run.chat("1");
    await here.send("LEAVES:download");
    /** That command, or another, ends, and its CLI has said all it has to say of it. */
    const ends = async (name = "download", how = "") => {
      run.open(name, how);
      await eventually(() => run.said("p1s1"), 4_000, "all its CLI had to say");
    };
    return { ...run, here, ends };
  }

  test("the turn its chat is woken for goes on from there with the next account, and says so in place of the limit's sentence", async () => {
    const { here, ends, sent, audits, starts } = await left();
    await ends();
    const done = await here.woken();
    expect(done.text).toStartWith(`${MOVED}Done: `);
    expect(done.text).not.toContain(LIMIT);
    expect(sent(`[telegram] ${GO_ON}`)).toEqual([ON_SECOND]);
    expect(starts()).toEqual(["tok-first", "tok-second"]);
    expect(audits).toContainEqual({ action: "cli_account_limited", details: expect.objectContaining({ account: "first", known: true }) });
  });

  test("the same where it had worked before it was refused: what it did stays the turn's, and it goes on from it", async () => {
    const { here, open, woken, sent } = await left();
    open("download.says", "reads");
    open("download");
    await eventually(() => woken.length > 0, 4_000, "the chat woken");
    const turn = here.woken();
    await eventually(() => here.read().includes("It has ended: reading its log."), 4_000, "the turn follows what its CLI does");
    open("download.read");
    const done = await turn;
    expect(done.text).toStartWith(`It has ended: reading its log.\n\n${MOVED}Done: `);
    expect(sent(`[telegram] ${GO_ON}`)).toEqual([ON_SECOND]);
    // The log it read by itself, and the two steps of the answer on the next account.
    expect(done.toolSteps).toHaveLength(3);
  });

  test("not where a helper it started was, on another model with a limit of its own, before its answer or after it: that stands, and nothing moves", async () => {
    for (const when of ["helper first", "helper last"]) {
      const { here, ends, open, audits, starts, service } = await left({ limited: "" });
      open("download.says", when);
      await ends();
      expect([when, (await here.woken()).text, starts()]).toEqual([when, "Finished: download", ["tok-first"]]);
      expect([audits, service.rotation.says("fake", "first")]).toEqual([[], []]);
    }
  });

  test("nor where a helper was while a message was being answered: that is answered", async () => {
    const { here, open, starts } = await left({ limited: "" });
    open("now", "helper");
    expect((await here.send("HOLD:now")).text).toBe("On it.\n\nHeld: now");
    expect(starts()).toEqual(["tok-first"]);
  });

  test("what it had said and done by itself, read in front of a message that is refused, stays in the answer; and the message goes to the next account, not a word to go on", async () => {
    for (const how of ["", "reads", "helper last"]) {
      const { here, ends, open, sent } = await left();
      open("download.says", how);
      open("download.read");
      await ends("download", "room");
      open("now", "tok-first");
      const done = await here.send("HOLD:now");
      const reads = how === "reads";
      // The stand-in names an end the once: where that was its helper's, the message's own refusal says none.
      expect([how, done.text]).toEqual([how, `${reads ? "It has ended: reading its log.\n\n" : ""}Finished: download\n\n${how === "helper last" ? NOTE : MOVED}On it.Held: now`]);
      expect([sent("HOLD:now"), done.toolSteps.length]).toEqual([["tok-first prompt p1s1", ON_SECOND], reads ? 1 : 0]);
    }
  });

  test("and it is kept masked of every credential its commands could have met, as an answer is", async () => {
    const { here, ends, open } = await left({ known: { DEPLOY_KEY: "k3y_of_the_deploy" } });
    await here.send("LEAVES:k3y_of_the_deploy");
    await ends("k3y_of_the_deploy", "room");
    open("now", "tok-first");
    const done = await here.send("HOLD:now");
    expect(done.text).toStartWith("Finished: ");
    expect(done.text).toEndWith("On it.Held: now");
    expect(JSON.stringify(done)).not.toContain("k3y");
  });

  test("a message the person wrote meanwhile goes to the next account too, after what its CLI goes on with", async () => {
    const { here, ends, open, sent } = await left();
    await ends();
    open("now");
    const waiting = ["HOLD:now"];
    const done = await here.send("(woken)", { ownWords: true, systemEvent: true, steer: () => (waiting.length > 0 ? { role: "user", content: waiting.shift()! } : null) });
    expect([sent(`[telegram] ${GO_ON}`), sent("HOLD:now")]).toEqual([[ON_SECOND], [ON_SECOND]]);
    expect(done.text).toEndWith("On it.Held: now");
  });

  test("on a CLI whose account is files in the agent's folder: its one process is started again on the next account", async () => {
    const { here, ends, starts } = await left({ files: true });
    await ends();
    expect((await here.woken()).text).toStartWith(`${MOVED}Done: `);
    expect(starts()).toEqual(["tok-first", "tok-second"]);
  });

  test("with every account at its limit, or the one account, what it said stands: the account is marked, and nothing is sent", async () => {
    const every = await left();
    every.service.rotation.marked(every.row, { id: "coder", name: "Coder", external: every.agent.config.external! }, "second", { until: Date.now() + 7_200_000, known: true }, "default");
    const one = await left({ external: { accounts: undefined } });
    for (const { here, ends, starts, service } of [every, one]) {
      await ends();
      expect((await here.woken()).text).toBe(LIMIT);
      expect(starts()).toEqual(["tok-first"]);
      expect(service.rotation.says("fake", "first")).toEqual(["At its limit: for about 60 minutes more."]);
    }
  });

  test("stopped by the person meanwhile, the turn ends there, and goes on nowhere", async () => {
    const { here, open, woken, starts } = await left({ quietMs: 5_000 });
    open("download");
    await eventually(() => woken.length > 0, 4_000, "the chat woken");
    const stop = new AbortController();
    const turn = here.send("(woken)", { ownWords: true, systemEvent: true, signal: stop.signal });
    await eventually(() => here.read().includes(LIMIT), 4_000, "the limit's sentence read");
    stop.abort();
    expect(await turn).toMatchObject({ text: LIMIT, iterations: 0 });
    expect(starts()).toEqual(["tok-first"]);
  });

  test("is refused in that conversation alone: what its CLI says of another's command is that one's answer", async () => {
    const { chat, here, open, ends, woken, starts } = await left();
    const other = chat("2");
    await other.send("LEAVES:upload");
    await ends();
    open("upload", "room");
    await eventually(() => woken.includes("2"), 4_000, "the other chat woken");
    expect((await other.woken()).text).toBe("Finished: upload");
    expect(starts()).toEqual(["tok-first"]);
    expect((await here.woken()).text).toStartWith(MOVED);
  });

  test("is refused then alone: once a message was answered there, or a turn has read of it, what it says next by itself is its answer", async () => {
    const answered = await left();
    await answered.here.send("LEAVES:upload");
    await answered.ends();
    answered.open("now");
    expect((await answered.here.send("HOLD:now")).text).toContain("Held: now");
    await answered.ends("upload", "room");
    expect((await answered.here.woken()).text).toBe("Finished: upload");

    const read = await left({ external: { accounts: undefined } });
    await read.here.send("LEAVES:upload");
    await read.ends();
    await read.here.woken();
    read.agent.config.external = { ...read.agent.config.external!, accounts: ["first", "second"] };
    read.waits(3_600_000);
    await read.ends("upload", "room");
    expect((await read.here.woken()).text).toBe("Finished: upload");
  });
});
