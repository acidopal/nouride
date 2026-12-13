/**
 * A step that runs long says for how long (`openCall`, `LiveStepLine`): a download or a server a coding CLI left at
 * work ran for minutes with the chat's line saying "Bash" and nothing more, a wait with nothing said.
 */

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { TurnStep } from "@nouride/wire";
import { LiveStepLine } from "@/commons/components/turns/StepLine";
import { openCall } from "@/commons/lib/steps";

const step = (seq: number, kind: TurnStep["kind"], text: string, ms: number, callId?: string): TurnStep => ({ seq, at: seq * 1000, kind, text, ms, ...(callId ? { callId, name: "Bash" } : {}) });
/** A call begun 5 s into the turn, still at work. */
const OPEN = [step(1, "reasoning", "Looking at the page", 2_000), step(2, "tool", "curl -L cloudflared", 3_000, "c1")];
const text = (steps: TurnStep[], elapsedMs: number, output?: { callId: string; line: string }) =>
  renderToString(createElement(LiveStepLine, { steps, elapsedMs, running: true, ...(output ? { output } : {}) })).replace(/<[^>]*>/g, "");

describe("a call still at work", () => {
  test("runs from where it began by the turn's clock; one that ended, or waits on a person, is none", () => {
    expect(openCall(OPEN, 50_000)).toEqual({ text: "curl -L cloudflared", forMs: 45_000, callId: "c1" });
    // The model thinking beside it does not end it.
    expect(openCall([...OPEN, step(3, "reasoning", "still downloading", 1_000)], 50_000)?.forMs).toBe(45_000);
    expect(openCall([...OPEN, step(3, "tool_done", "Bash ok", 40_000, "c1")], 50_000)).toBeNull();
    expect(openCall([...OPEN, step(3, "waiting", "waiting for approval: exec", 1_000)], 50_000)).toBeNull();
    expect(openCall([], 5_000)).toBeNull();
  });

  test("the line says for how long once that is long, and not before; a long command never cuts it off", () => {
    expect(text(OPEN, 50_000)).toContain("curl -L cloudflared· for 45s");
    expect(text(OPEN, 9_000)).not.toContain("· for");
    const long = [step(1, "tool", `exec for i in $(seq 1 8); do echo "step $i of 8"; sleep 3; done ${"x".repeat(200)}`, 5_000, "c1")];
    const html = renderToString(createElement(LiveStepLine, { steps: long, elapsedMs: 50_000, running: true }));
    const ran = /<span class="([^"]*)">· for (?:<!-- -->)?45s<\/span>/.exec(html);
    expect(ran?.[1]).toContain("shrink-0");
    expect(ran?.[1]).not.toContain("truncate");
  });
});

describe("the line a long call printed last", () => {
  const printed = { callId: "c1", line: "  45.2M  100%  9.1MB/s" };

  test("under the long step, the call's own: not before it is long, not another call's, not once the call has ended", () => {
    expect(text(OPEN, 50_000, printed)).toContain("Last line printed: " + printed.line);
    expect(text(OPEN, 9_000, printed)).not.toContain(printed.line);
    expect(text(OPEN, 50_000, { callId: "c0", line: printed.line })).not.toContain(printed.line);
    expect(text([...OPEN, step(3, "tool_done", "Bash ok", 40_000, "c1")], 50_000, printed)).not.toContain(printed.line);
  });
});
