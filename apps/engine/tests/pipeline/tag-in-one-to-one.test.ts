/**
 * A one-to-one chat where what the person writes names another agent with a tag. The chat is one agent's conversation
 * with one person: the tag is a word in the message, which the agent it was written to reads and may act on with
 * `ask_agent`. It never starts the tagged agent on the message as well.
 *
 * It did: on the dashboard, a message in one agent's chat that tagged another ran both, the second in a conversation
 * the person had never opened with it, and both turns kept the name the page had addressed the message with, so it
 * read there as written to the second agent from the first.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { LocalGateway } from "@/modules/gateways/local.ts";
import { envelope } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";
import { eventually } from "../wait.ts";

const benches: Bench[] = [];
afterEach(() => {
  for (const bench of benches.splice(0)) bench.dispose();
});

const ANSWERS = [{ text: "on it" }, { text: "on it too" }];

describe("a tag written in a one-to-one chat on the dashboard", () => {
  test("is read by the agent the chat is with, as the person wrote it, and starts no turn of the agent it names", async () => {
    const local = new LocalGateway();
    const bench = await pipelineBench({ gateways: [local], agents: ["nouva", "nox"], turns: ANSWERS });
    benches.push(bench);
    bench.pipeline.attach();

    local.dispatch({ agent: "nouva", chatId: "web-1", text: "tolong tanya @nox apa kabar", senderId: "u1", senderVerified: true });
    await eventually(() => bench.turns.forChat(local.id, "web-1").some((turn) => turn.status !== "running"), 10_000, "the turn to end");
    await bench.pipeline.idle();

    const turns = bench.turns.forChat(local.id, "web-1");
    expect(turns.map((turn) => turn.agentId)).toEqual(["nouva"]);
    // Their words alone: the name the page addressed the message with is not among them.
    expect(turns[0]!.prompt).toBe("tolong tanya @nox apa kabar");
    expect(bench.requests).toHaveLength(1);
  });
});

describe("a tag written to a bot several agents share", () => {
  /** Two agents behind the one connection, and a message that names both. */
  async function shared(chatType: "dm" | "group") {
    const bench = await pipelineBench({
      agents: ["nouva", "nox"],
      turns: ANSWERS,
      config: { gateways: { telegram: { main: { enabled: false, token: "telegram-main", agent: "nouva" } } }, agents: { mentions_enabled: true } },
    });
    benches.push(bench);
    bench.pipeline.attach();
    bench.gateway.receive(envelope({ chatType, timestamp: Date.now(), text: "@nouva tolong cek, @nox juga" }));
    await eventually(() => bench.turns.forChat("telegram:main", "chat-1").some((turn) => turn.status !== "running"), 10_000, "a turn to end");
    await bench.pipeline.idle();
    return bench.turns.forChat("telegram:main", "chat-1").map((turn) => turn.agentId).sort();
  }

  test("in a one-to-one chat the one it is routed to answers, alone; in a group each agent named does", async () => {
    expect(await shared("dm")).toEqual(["nouva"]);
    expect(await shared("group")).toEqual(["nouva", "nox"]);
  });
});
