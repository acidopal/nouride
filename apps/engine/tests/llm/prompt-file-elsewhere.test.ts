/**
 * What a model's harness says of a file for another chat: it goes with `send_message`.
 *
 * `send_file` reaches the chat its call is in and no other. Asked in the dashboard to send a PDF to a WhatsApp group,
 * an agent had that tool alone to reach for, and scheduled a job to carry the file. The words are one constant, which
 * a coding CLI's instruction says too (`external-agents/cli-project-conventions.test.ts` holds it there).
 */

import { expect, test } from "bun:test";
import { FILE_TO_ANOTHER_CHAT } from "@/modules/llm/prompt/harness-limits.ts";
import { buildSystemPrompt } from "@/modules/llm/prompt/index.ts";
import { fakeAgent } from "../helpers.ts";

const tool = (name: string) => ({ name, description: "", parameters: {} });

function prompt(tools: string[]): string {
  return buildSystemPrompt({
    agent: fakeAgent(),
    tools: tools.map(tool),
    harness: { approvalRequired: [], approvalAvailable: true, maxToolIterations: 25, commands: [], truncates: false, workspace: { dir: "/w", roots: ["/w"] } },
    gateway: "telegram",
    chatId: "1",
    chatType: "dm",
    sessionId: "s",
    model: "m",
    timezone: "UTC",
    now: new Date("2026-08-19T00:00:00Z"),
  } as never).text;
}

const SAID = "A file for another chat goes with `send_message` (its `path`, or `paths` for several), under your words as its caption: `send_file` reaches only the chat you are in.";

test("an agent that holds send_message is told, on the line that says when to use it, that a file for another chat goes with it", () => {
  expect(FILE_TO_ANOTHER_CHAT).toBe(SAID);
  expect(prompt(["send_file", "send_message"])).toContain(`or to check that a message went. ${SAID}`);
});

test("an agent that holds send_file alone is pointed at no tool it does not hold", () => {
  expect(prompt(["send_file"])).not.toContain("send_message");
});
