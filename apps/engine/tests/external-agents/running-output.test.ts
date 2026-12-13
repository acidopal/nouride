/**
 * A coding CLI's running command, its last line of output: what its connector reports while the command runs, read
 * into the turn's `output` (`commons/output-line.ts`). Codex's connector sends each piece of a command's output as it
 * comes, in the update's `_meta.terminal_output_delta` (`terminal_output` where a client asked for that name); Claude
 * Code's sends a command's output only when it ends, so its running call has no line.
 */

import { describe, expect, test } from "bun:test";
import type { SessionUpdate } from "@nouride/acp";
import { KeptMasked } from "@/modules/external-agents/kept-masked.ts";
import { UpdateReader } from "@/modules/external-agents/updates.ts";
import { OutputLine } from "@/commons/output-line.ts";
import { eventually } from "../wait.ts";

/** A reader as the runner makes one; `masked: null`, one made without a masker. */
function reader(masked: (() => (piece: string) => string) | null = () => (piece) => piece) {
  const steps: { kind: string; text: string; detail?: Record<string, unknown> }[] = [];
  let now = 1_000;
  const read = new UpdateReader({ text: () => {}, activity: (kind, text, detail) => steps.push({ kind, text, ...(detail ? { detail } : {}) }), plan: () => {}, preamble: async () => false }, () => now, masked ? { masked } : {});
  return { read, steps, outputs: () => steps.filter((step) => step.kind === "output"), tick: (ms: number) => void (now += ms) };
}

const started: SessionUpdate = { sessionUpdate: "tool_call", toolCallId: "c1", title: "npm install", kind: "execute", status: "in_progress" };
const piece = (data: string, key = "terminal_output_delta"): SessionUpdate => ({ sessionUpdate: "tool_call_update", toolCallId: "c1", _meta: { [key]: { data, terminal_id: "c1" } } });

describe("a CLI's command while it runs", () => {
  test("Codex's pieces: the last line it is at, with its call, at most once in three seconds, and none after it ends", async () => {
    const r = reader();
    r.read.read(started);
    r.read.read(piece("npm warn deprecated inflight@1.0.6\n"));
    // Within the three seconds: held, and the newer line said in its place once they are past.
    r.read.read(piece("added 1"));
    expect(r.outputs()).toEqual([{ kind: "output", text: "npm warn deprecated inflight@1.0.6", detail: { callId: "c1", name: "execute" } }]);
    r.tick(3_000);
    r.read.read(piece("12 packages in 4s\n", "terminal_output"));
    expect(r.outputs().map((step) => step.text)).toEqual(["npm warn deprecated inflight@1.0.6", "added 112 packages in 4s"]);
    // A line held a moment before the call ends: dropped with it.
    r.tick(2_980);
    r.read.read(piece("audited 113 packages\n"));
    r.read.read({ sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", _meta: { terminal_output_delta: { data: "the last piece\n", terminal_id: "c1" } } });
    // A wait as long, begun after the held line's: once it is over, the held line's is too.
    const probed: string[] = [];
    const probe = new OutputLine((line) => probed.push(line), 20, () => 0);
    probe.line("a");
    probe.line("b");
    await eventually(() => probed.length === 2, 2_000, "a wait as long as the held line's");
    r.tick(3_000);
    r.read.read(piece("after its end\n"));
    expect(r.outputs()).toHaveLength(2);
    expect(r.steps.filter((step) => step.kind === "tool_done")).toHaveLength(1);
  });

  test("an update with no piece of output in it says nothing: Claude Code's reports of a running command", () => {
    const r = reader();
    r.read.read(started);
    r.read.read({ sessionUpdate: "tool_call_update", toolCallId: "c1", title: "npm install", status: "in_progress", content: [{ type: "content", content: { type: "text", text: "```\nnpm install\n```" } }] });
    r.read.read({ sessionUpdate: "tool_call_update", toolCallId: "c1", _meta: { claudeCode: { toolName: "Bash" } } });
    r.read.end();
    expect(r.outputs()).toEqual([]);
  });

  test("a reader made without a masker says no command's output: never a line unmasked", () => {
    const r = reader(null);
    r.read.read(started);
    r.read.read(piece("token=ghp_0123456789abcdefghij\n"));
    r.tick(3_000);
    r.read.read(piece("done\n"));
    expect(r.outputs()).toEqual([]);
  });

  test("its pieces masked as a stream before they are cut into lines: a value its CLI met, split between two reports, never shows in part", () => {
    const r = reader(() => new KeptMasked(() => ({ GH_TOKEN: "ghp_0123456789abcdefghij" })).printed());
    r.read.read(started);
    r.read.read(piece("pushing with ghp_0123"));
    r.tick(3_000);
    r.read.read(piece("456789abcdefghij\n"));
    r.tick(3_000);
    r.read.read(piece("done\n"));
    expect(r.outputs().length).toBeGreaterThan(0);
    expect(r.outputs().some((step) => step.text.includes("ghp_0123"))).toBe(false);
    expect(r.outputs().at(-1)?.text).toBe("done");
  });
});
