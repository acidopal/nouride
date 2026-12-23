/**
 * Whom an overheard message was to (`room-memory.ts`).
 *
 * In a group each bot is handed the message its own way: the tagged bot's copy has its tag taken off, another's still
 * holds it, and the copy that came first is the one the room keeps. Asked in a group to run a command, Codex read
 * above it "Tester: Use your Nouride tool ask_agent to ask codex to reply with the word kiwi", which had tagged Nova,
 * took it for its own, and answered with what that got it.
 */

import { describe, expect, test } from "bun:test";
import type { MessageEnvelope } from "@nouride/shared";
import { RoomMemory } from "@/modules/pipeline/room-memory.ts";
import type { PipelineDeps } from "@/modules/pipeline/deps.ts";
import { envelope, fakeAgent } from "../helpers.ts";

const GATEWAYS = ["nova", "codex", "grok"].map((agent) => ({ id: `telegram:${agent}`, agent }));

function rooms(): RoomMemory {
  const deps = { config: { gateways: GATEWAYS, agents: { groupContextMessages: 5 }, people: [] }, attachmentIndex: undefined, chatEvents: undefined } as unknown as PipelineDeps;
  return new RoomMemory(deps, { outbound: { authorOf: () => null } } as never);
}

/** One message as one bot was handed it. */
const heard = (bot: string, id: string, text: string, at: number, mentionsSelf = false): MessageEnvelope =>
  envelope({ id, text, timestamp: at, chatType: "group", chatId: "-5550007777", gateway: "telegram", gatewayId: `telegram:${bot}`, senderName: "Tester", ...(mentionsSelf ? { mentionsSelf: true } : {}) });

const codex = () => {
  const agent = fakeAgent();
  agent.config = { ...agent.config, id: "codex" };
  return agent;
};

describe("a message that tagged one bot, read by another agent later", () => {
  const ASK = "ask codex to reply with the word kiwi";
  const run = heard("codex", "2", "run date -u", 9_000, true);

  test("says whom it was to, whichever bot's copy came first", () => {
    const own = heard("nova", "1", ASK, 1_000, true);
    const others = heard("codex", "1", `@nova_bot ${ASK}`, 1_000);

    const ownFirst = rooms();
    for (const copy of [own, others, run]) ownFirst.observe(copy);
    expect(ownFirst.overheardBefore(codex(), run, [], 0)).toEndWith(`\nTester, to nova: ${ASK}`);

    const othersFirst = rooms();
    for (const copy of [others, own, run]) othersFirst.observe(copy);
    expect(othersFirst.overheardBefore(codex(), run, [], 0)).toEndWith(`\nTester, to nova: @nova_bot ${ASK}`);
  });

  test("names each one it tagged, once; one that tagged nobody is said as before", () => {
    const memory = rooms();
    memory.observe(heard("nova", "1", "@grok_bot both of you, look", 1_000, true));
    memory.observe(heard("grok", "1", "@nova_bot @grok_bot both of you, look", 1_000, true));
    memory.observe(heard("grok", "1", "@nova_bot @grok_bot both of you, look", 1_000, true));
    memory.observe(heard("codex", "3", "lunch?", 2_000));
    const block = memory.overheardBefore(codex(), run, [], 0);
    expect(block).toContain("\nTester, to nova and grok: @grok_bot both of you, look\n");
    expect(block).toEndWith("\nTester: lunch?");
  });
});
