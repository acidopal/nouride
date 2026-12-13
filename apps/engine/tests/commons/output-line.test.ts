/**
 * A running call's last line of output (`commons/output-line.ts`): the line it is at, cut, said at most once in a few
 * seconds with the latest kept, and masked as the call's result is before anyone sees it. A step that ran for minutes
 * said "exec" and how long, and nothing of what it was doing.
 */

import { describe, expect, test } from "bun:test";
import type { Tool, ToolContext } from "@nouride/shared";
import { OutputCapture } from "@/modules/tools/builtins/exec-output.ts";
import { withSecretMask } from "@/modules/tools/secret-mask.ts";
import { LastLine, OUTPUT_LINE_CHARS, OutputLine } from "@/commons/output-line.ts";
import { eventually } from "../wait.ts";

const KEY = "sk-live-0123456789abcdef";

describe("the line a call is at", () => {
  test("the last line with anything in it, a line split across pieces whole, and a progress line rewritten with \\r", () => {
    const lines = new LastLine();
    expect(lines.push("")).toBeNull();
    expect(lines.push("\n\n  \n")).toBeNull();
    expect(lines.push("Cloning into 'app'...\nReceiving obj")).toBe("Receiving obj");
    expect(lines.push("ects: 40%")).toBe("Receiving objects: 40%");
    expect(lines.push("\rReceiving objects: 100%\r\n\n")).toBe("Receiving objects: 100%");
    expect(lines.push("done.\r\n")).toBe("done.");
  });

  test("said at once, then at most once in the wait with the newest kept, cut, and nothing after the call ends", async () => {
    let now = 0;
    const said: string[] = [];
    const line = new OutputLine((text) => said.push(text), 40, () => now);
    line.line("first");
    line.line("second");
    line.line("  third  ");
    expect(said).toEqual(["first"]);
    now = 40;
    await eventually(() => said.length === 2, 2_000, "the newest line held through the wait");
    expect(said).toEqual(["first", "third"]);
    // Past the wait, a line is said at once, and one held before it is not said after it.
    line.line("fourth");
    now = 100;
    line.line("fifth");
    expect(said).toEqual(["first", "third", "fifth"]);
    // A wait as long, begun after the held line's: once it is over, the held line's is too.
    const probed: string[] = [];
    const probe = new OutputLine((text) => probed.push(text), 40, () => now);
    probe.line("a");
    probe.line("b");
    await eventually(() => probed.length === 2, 2_000, "a wait as long as the held line's");
    expect(said).toEqual(["first", "third", "fifth"]);
    line.line("x".repeat(OUTPUT_LINE_CHARS * 2));
    line.stop();
    line.line("after the end");
    now = 1_000;
    line.line("after the end");
    expect(said).toEqual(["first", "third", "fifth"]);
    // A line held when the call ended is dropped with it.
    const cut = new OutputLine((text) => said.push(text), 10, () => now);
    cut.line("y".repeat(OUTPUT_LINE_CHARS * 2));
    expect(said.at(-1)!.length).toBeLessThanOrEqual(OUTPUT_LINE_CHARS);
  });
});

describe("masked as the result is", () => {
  test("`exec`'s output: the line is told after the credentials handed to the command are masked, a value split across pieces too", () => {
    const lines: string[] = [];
    const capture = new OutputCapture({ env: { DEPLOY_KEY: KEY }, diskCapChars: 1_000_000, onLine: (line) => lines.push(line) });
    capture.push("stdout", "uploading\n");
    capture.push("stdout", `using ${KEY.slice(0, 10)}`);
    capture.push("stdout", `${KEY.slice(10)} now\n`);
    capture.finish();
    expect(lines.at(-1)).toContain("now");
    expect(lines.some((line) => line.includes(KEY) || line.includes(KEY.slice(0, 10)))).toBe(false);
  });

  test("any tool's line: masked against what the agent's commands hold, as its result is", async () => {
    const told: string[] = [];
    const tool = {
      definition: { name: "exec", description: "", parameters: { type: "object", properties: {} } },
      requiresApproval: false,
      async execute(_args: Record<string, unknown>, ctx: ToolContext) {
        ctx.outputLine?.(`token ${KEY} sent`);
        return { content: "ok", isError: false };
      },
    } as unknown as Tool;
    const masked = withSecretMask(tool, () => ({ DEPLOY_KEY: KEY }));
    await masked.execute({}, { agentId: "nouva", outputLine: (line: string) => told.push(line) } as unknown as ToolContext);
    expect(told).toHaveLength(1);
    expect(told[0]).not.toContain(KEY);
    expect(told[0]).toContain("sent");
  });
});
