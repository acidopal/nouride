/**
 * A running call's last line of output (`commons/output-line.ts`): the line it is at, cut, said at most once in a few
 * seconds with the latest kept, and masked as the call's result is before anyone sees it. A step that ran for minutes
 * said "exec" and how long, and nothing of what it was doing.
 */

import { describe, expect, test } from "bun:test";
import type { Tool, ToolContext } from "@nouride/shared";
import { OutputCapture } from "@/modules/tools/builtins/exec-output.ts";
import { withSecretMask } from "@/modules/tools/secret-mask.ts";
import { LastLine, OUTPUT_LINE_CHARS, OutputLine, PrintedLines } from "@/commons/output-line.ts";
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

describe("masked as the result is, as a stream, before it is cut into lines", () => {
  /** What a call printed, through the secret mask as the registry wraps every tool, cut into lines as the caller does. */
  async function printedLines(pieces: (string | [string, "stdout" | "stderr"])[], known: Record<string, string>, own: Record<string, string> = {}): Promise<string[]> {
    const lines: string[] = [];
    const tool = {
      definition: { name: "exec", description: "", parameters: { type: "object", properties: {} } },
      requiresApproval: false,
      async execute(_args: Record<string, unknown>, ctx: ToolContext) {
        for (const piece of pieces) (typeof piece === "string" ? ctx.outputPiece?.(piece) : ctx.outputPiece?.(piece[0], piece[1]));
        return { content: "ok", isError: false };
      },
    } as unknown as Tool;
    const cut = new PrintedLines(new OutputLine((line) => lines.push(line), 0));
    await withSecretMask(tool, () => known, () => own).execute({}, { agentId: "nouva", outputPiece: cut.piece } as unknown as ToolContext);
    return lines;
  }

  test("`exec`'s pieces: masked of the credentials handed to the command before they leave it, a value split across two too", () => {
    const pieces: string[] = [];
    const capture = new OutputCapture({ env: { DEPLOY_KEY: KEY }, diskCapChars: 1_000_000, onPiece: (piece) => pieces.push(piece) });
    capture.push("stdout", "uploading\n");
    capture.push("stdout", `using ${KEY.slice(0, 10)}`);
    capture.push("stdout", `${KEY.slice(10)} now\n`);
    capture.finish();
    expect(pieces.join("")).toContain("now");
    expect(pieces.some((piece) => piece.includes(KEY.slice(0, 10)))).toBe(false);
  });

  test("a value known to the conversation, split between two pieces: no line ever holds its first part", async () => {
    const lines = await printedLines(["A=sk-0123", "456789abcdef\n", "done\n"], { SENT_KEY: "sk-0123456789abcdef" });
    expect(lines.some((line) => line.includes("sk-0123"))).toBe(false);
    expect(lines.at(-1)).toBe("done");
  });

  test("each stream masked and cut on its own: stderr between two pieces of a value on stdout releases nothing of it", async () => {
    // With one masker for both, stderr's piece broke the match of the value held from stdout, and its first part went out.
    const lines = await printedLines([["token nr_ctl_3f9a", "stdout"], ["warning: slow\n", "stderr"], ["1c2b7d done\n", "stdout"]], {}, { CONTROL: "nr_ctl_3f9a1c2b7d" });
    expect(lines.some((line) => line.includes("nr_ctl_3f9a"))).toBe(false);
    expect(lines).toContain("warning: slow");
    // And `exec` says which stream each piece came from.
    const said: [string, string][] = [];
    const capture = new OutputCapture({ env: {}, diskCapChars: 1_000_000, onPiece: (piece, stream) => said.push([piece, stream]) });
    capture.push("stdout", "out\n");
    capture.push("stderr", "err\n");
    capture.finish();
    expect(said).toEqual([["out\n", "stdout"], ["err\n", "stderr"]]);
  });

  test("the daemon's own values, whole, and a key printed a line at a time: none of its lines shown", async () => {
    const pem = ["-----BEGIN PRIVATE KEY-----", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "BKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj", "-----END PRIVATE KEY-----"].join("\n");
    const lines = await printedLines(["token nr_ctl_3f9a", "1c2b7d\n", `${pem.split("\n")[1]}\n`, "tail\n"], {}, { CONTROL: "nr_ctl_3f9a1c2b7d", KEY_FILE: pem });
    expect(lines.some((line) => line.includes("nr_ctl_3f9a"))).toBe(false);
    expect(lines.some((line) => line.includes("MIIEvQIBADANBgkqhkiG9w0BAQEFAASC"))).toBe(false);
    expect(lines.at(-1)).toBe("tail");
  });
});
