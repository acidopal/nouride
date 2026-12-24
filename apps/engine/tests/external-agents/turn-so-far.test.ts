/**
 * What a turn has said and done over its prompts and its agent's accounts (`turn-so-far.ts`), apart from any CLI. How a
 * turn comes to a second account is in `account-move-while-busy.test.ts`.
 */

import { describe, expect, test } from "bun:test";
import type { SessionUpdate } from "@nouride/acp";
import { TurnSoFar } from "@/modules/external-agents/turn-so-far.ts";
import { UpdateReader } from "@/modules/external-agents/updates.ts";

const says = (text: string): SessionUpdate => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const step = (id: string, kind: "execute" | "fetch"): SessionUpdate[] => [
  { sessionUpdate: "tool_call", toolCallId: id, title: id, kind, status: "in_progress" },
  { sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" },
];

/** A prompt read to its end; `posted`: its words before a step, and its last at `rest`, went to the chat as messages of their own. */
async function read(updates: SessionUpdate[], { posted = false, rest = false } = {}): Promise<UpdateReader> {
  const reader = new UpdateReader({ text: () => {}, activity: () => {}, plan: () => {}, preamble: async () => posted });
  for (const update of updates) reader.read(update);
  if (rest) await reader.sayRest();
  await reader.settled();
  reader.end();
  return reader;
}

/** What a prompt was refused with. */
const REFUSED = "session/prompt: Internal error: You have hit your limit.";
const turn = () => new TurnSoFar({ role: "user", content: "push the fix" });
const asKept = (words: string) => words.replaceAll("hunter2", "•••");

describe("what a turn has said over its prompts", () => {
  test("is their words in order, with what was said of its account where it was said; and to its conversation, its words alone", async () => {
    const so = turn();
    so.reads(await read([says("Pushed.")]), asKept);
    so.says("_On the next account._");
    so.reads(await read([says("The key is hunter2.")]), asKept);
    expect(so.reply).toEqual({ text: "Pushed.\n\n_On the next account._\n\nThe key is •••.", conclusion: "The key is •••." });
    expect(so.own).toBe("Pushed.\n\nThe key is •••.");
  });

  test("where some went to the chat before the answer, the answer holds the rest, and the record all of it in its order", async () => {
    const so = turn();
    so.reads(await read([says("Pushed.")], { posted: true, rest: true }), asKept);
    so.says("_Waiting for the build._", true);
    so.says("_On the next account._");
    so.reads(await read([says("Done.")]), asKept);
    expect(so.reply).toEqual({ text: "_On the next account._\n\nDone.", told: "Pushed.\n\n_Waiting for the build._\n\n_On the next account._\n\nDone.", conclusion: "Done." });
  });

  test("all of it sent on the way: the last message is the answer, so the chat is not left with none", async () => {
    const so = turn();
    so.reads(await read([says("Looking."), ...step("s1", "execute"), says("Pushed.")], { posted: true, rest: true }), asKept);
    expect(so.reply).toEqual({ text: "Pushed.", told: "Looking.\n\nPushed." });
  });

  test("none sent on the way: the answer is the whole of it, and it is not told as one that went out in part", async () => {
    const so = turn();
    so.reads(await read([says("Looking. "), ...step("s1", "execute"), says("Pushed.")]), asKept);
    expect(so.reply).toEqual({ text: "Looking.\n\nPushed.", conclusion: "Pushed." });
  });

  test("nothing said by the agent is no answer, whatever was said of its account", () => {
    const so = turn();
    so.says("_Waiting for the build._", true);
    so.says("_On the next account._");
    expect(so.reply).toEqual({ text: "" });
  });

  test("the maker's sentence of a spent account, said as an answer, is taken back: what an earlier prompt answered is not", async () => {
    for (const whole of [false, true]) {
      const so = turn();
      so.reads(await read([says("Pushed.")]), asKept);
      so.reads(await read([says("You are out of credits.")]), asKept);
      so.unsay(whole);
      expect([so.reply, so.own]).toEqual([{ text: "Pushed." }, "Pushed."]);
    }
  });

  test("a refused prompt's own words stay, masked as any, but for the limit's sentence at their end; none of them where it is sent again whole", async () => {
    const said = [says("The key is hunter2."), ...step("s1", "execute"), says("You have hit your limit.")];
    for (const [whole, own] of [[false, "Pushed.\n\nThe key is •••.\n\nDone."], [true, "Pushed.\n\nDone."]] as const) {
      const so = turn();
      so.reads(await read([says("Pushed.")]), asKept);
      // Offered to no chat, so none of it is the chat's already.
      await so.failed(await read(whole ? [says("The key is hunter2."), { sessionUpdate: "usage_update", used: 7_000, size: 200_000 }, said.at(-1)!] : said), asKept, whole, REFUSED);
      so.reads(await read([says("Done.")]), asKept);
      expect([whole, so.own]).toEqual([whole, own]);
    }
  });
});

describe("what a refused prompt had said last", () => {
  test("is the agent's, and stays, where its refusal does not say it too", async () => {
    const so = turn();
    await so.failed(await read([...step("s1", "execute"), says("Pushed; no tag yet.")]), asKept, false, REFUSED);
    expect([so.own, so.reply]).toEqual(["Pushed; no tag yet.", { text: "Pushed; no tag yet." }]);
  });
});

describe("what a turn has done over its prompts", () => {
  test("is every step of theirs, a refused one's too, with a page it read marked as outside content; not the sentence it was refused with", async () => {
    const so = turn();
    await so.failed(await read([...step("s1", "fetch"), says("You have hit your limit.")]), asKept, false, REFUSED);
    so.reads(await read([...step("s2", "execute"), says("Done.")]), asKept);
    expect([so.calls, so.steps.map((one) => one.outside === true)]).toEqual([2, [true, false]]);
    expect(so.reply).toEqual({ text: "Done." });
  });

  test("its tokens are those its CLI reported; what it spends as it runs counts a prompt that reported none by its estimate, a refused one too", async () => {
    const so = turn();
    const context: SessionUpdate = { sessionUpdate: "usage_update", used: 7_000, size: 200_000 };
    await so.failed(await read([context]), asKept, true, REFUSED);
    expect([so.tokens, so.spent]).toEqual([null, 7_000]);
    so.spends(1_200, 9_000);
    so.spends(undefined, 300);
    expect([so.tokens, so.spent]).toEqual([1_200, 8_500]);
  });
});
