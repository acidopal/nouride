/**
 * In a group the mention that named the agent is taken off the message it answers. Claude Code on a smaller model took
 * that message for the identical one just sent to another agent ("This message is addressed to grok, not to me"), or
 * for one to nobody, and kept to it. An internal agent's prompt and a coding CLI's message now say it is to the agent.
 */

import { describe, expect, test } from "bun:test";
import type { TurnRequest } from "@/modules/llm/executor/types.ts";
import { promptOf } from "@/modules/external-agents/prompt.ts";
import { buildSystemPrompt, type HarnessFacts, type PromptContext } from "@/modules/llm/prompt/index.ts";
import { fakeAgent } from "../helpers.ts";

const HARNESS: HarnessFacts = { approvalRequired: [], approvalAvailable: false, maxToolIterations: 25, maxTurnDurationMs: 300_000, commands: ["/help"], truncates: true };

function context(chatType: PromptContext["chatType"]): PromptContext {
  return { agent: fakeAgent(), tools: [], harness: HARNESS, gateway: "telegram", chatId: "chat-1", chatType, senderName: "Sam", sessionId: "ses_1", model: "m", now: new Date("2026-08-11T00:00:00Z"), timezone: "Asia/Jakarta" };
}

const TO_YOU = "The last message, the one you answer, is to you: where it named you, your name was taken off its front.";

describe("the message an agent answers in a group is said to be to it", () => {
  test("in an internal agent's prompt, in a group and not in a DM", () => {
    expect(buildSystemPrompt(context("group")).text).toContain(TO_YOU);
    expect(buildSystemPrompt(context("dm")).text).not.toContain(TO_YOU);
  });

  test("at the head of a coding CLI's message, in a group and not in a DM or for a system event", async () => {
    const turn = (fields: Partial<TurnRequest>) => ({ gateway: "telegram", senderName: "Mira", toolset: { get: () => undefined }, ...fields }) as unknown as TurnRequest;
    const said = async (fields: Partial<TurnRequest>) => {
      const [block] = await promptOf({ role: "user", content: "push the fix" }, turn(fields), "", { image: false, audio: false });
      return block?.type === "text" ? block.text : "";
    };
    expect(await said({ chatType: "group", roomName: "Nouride Dev" })).toBe('[telegram · group "Nouride Dev" · this message is to you] Mira: push the fix');
    expect(await said({ chatType: "dm" })).toBe("[telegram · DM] Mira: push the fix");
    expect(await said({ chatType: "group", roomName: "Nouride Dev", systemEvent: true } as Partial<TurnRequest>)).toBe('[telegram · group "Nouride Dev"] push the fix');
  });
});
