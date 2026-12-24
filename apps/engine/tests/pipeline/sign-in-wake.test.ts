/**
 * The turn an agent is woken for where the one before left a sign-in others share made again and written down nowhere
 * (`pipeline/sign-in-wake.ts`): in that chat, as the daemon's own message, once the answer is out. What there is to say
 * is `setup/sign-in-windows.ts`'s, with a test of its own.
 */

import { afterEach, expect, test } from "bun:test";
import type { ChatMessage } from "@nouride/shared";
import { envelope } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";
import { eventually } from "../wait.ts";

const benches: Bench[] = [];
afterEach(() => {
  for (const bench of benches.splice(0)) bench.dispose();
});

const LEFT = "[System event: not a message from a person.]\nThe window was closed.";
const turnsOf = (bench: Bench) => bench.turns.forChat("telegram:main", "chat-1");

/** A chat whose agent answers with `texts`, one a turn; `left`: what there is to say after each turn, in order. */
async function chat(texts: string[], left: (string | null | Error)[], meanwhile?: (bench: Bench) => void) {
  const looked: string[] = [];
  const signInLeft = async (agentId: string) => {
    looked.push(agentId);
    const next = left.shift() ?? null;
    if (next instanceof Error) throw next;
    return next;
  };
  const bench: Bench = await pipelineBench({
    turns: texts.map((text) => ({ text })),
    deps: { signInLeft },
    fetch: (scripted) => (async (...args: Parameters<typeof fetch>) => {
      meanwhile?.(bench);
      return await scripted(...args);
    }) as typeof fetch,
  });
  benches.push(bench);
  bench.pipeline.attach();
  const say = async (id: string, text: string) => {
    const before = looked.length;
    bench.gateway.receive(envelope({ id, text, timestamp: Date.now() }));
    await eventually(() => looked.length > before, 4_000, "the turn to be over");
    await bench.pipeline.idle();
  };
  return { bench, looked, say };
}

test("it reads the daemon's message in the same chat, and with nothing to say the chat reads nothing", async () => {
  const { bench, looked, say } = await chat(["Posted.", "."], [LEFT]);
  await say("m1", "Done, signed in.");
  await eventually(() => looked.length === 2 && turnsOf(bench).every((turn) => turn.status !== "running"), 4_000, "the woken turn");
  expect(turnsOf(bench).map((turn) => turn.cause?.via ?? null)).toEqual([null, "sign-in window closed"]);
  expect(looked).toEqual(["nouva", "nouva"]);
  // A message to it, not words on a result of its own command.
  const { messages } = bench.requests.at(-1) as { messages: ChatMessage[] };
  expect(messages.filter((message) => JSON.stringify(message.content).includes("The window was closed.")).map((message) => message.role)).toEqual(["user"]);
  expect(bench.gateway.sent.map((message) => message.text)).toEqual(["Posted."]);
});

test("where the chat is no platform's, nothing is looked for: it is found after the agent's next turn in one that is", async () => {
  const { bench, looked } = await chat(["Posted."], [LEFT], (made) => void made.gateways.delete("telegram:main"));
  bench.gateway.receive(envelope({ id: "m1", text: "Done, signed in.", timestamp: Date.now() }));
  await eventually(() => turnsOf(bench).length === 1 && turnsOf(bench).every((turn) => turn.status !== "running"), 4_000, "the turn");
  await bench.pipeline.idle();
  expect([looked, turnsOf(bench).length]).toEqual([[], 1]);
});

test("nothing left, nobody is woken; and a look that fails takes nothing from the answer", async () => {
  const { bench, looked, say } = await chat(["One.", "Two."], [null, new Error("the folder cannot be read")]);
  await say("m1", "one");
  await say("m2", "two");
  await eventually(() => turnsOf(bench).length === 2 && turnsOf(bench).every((turn) => turn.status !== "running"), 4_000, "both turns");
  expect(looked).toEqual(["nouva", "nouva"]);
  expect(bench.gateway.sent.map((message) => message.text)).toEqual(["One.", "Two."]);
  expect(turnsOf(bench).map((turn) => turn.cause?.via ?? null)).toEqual([null, null]);
});
