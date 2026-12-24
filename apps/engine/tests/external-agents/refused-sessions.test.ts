/**
 * Which of a coding CLI's refusals for a limit are a session's own (`CliConnection.refused`), said with no prompt running
 * in the shapes Claude Code's connector sends them (claude-agent-acp 0.119.2, read from real runs against a stand-in for
 * its maker). A helper the CLI started itself may be on a model with a limit of its own: its refusal is said in the same
 * session, by the same update, while the session itself is answered. Taken for the session's, that answer was thrown
 * away and its agent left an account with room.
 */

import { describe, expect, test } from "bun:test";
import { BUILT_IN_CLIS } from "@nouride/acp";
import { CliConnection } from "@/modules/external-agents/connection.ts";

const CLAUDE = BUILT_IN_CLIS.find((row) => row.id === "claude-code")!;
const UNTIL = 1_798_382_909;

const counts = (used: number, more: object = {}, meta: object = {}) => ({ sessionUpdate: "usage_update", used, size: 1_000_000, ...more, _meta: { ...meta, "_claude/model": "claude-haiku-5-5" } });
const says = (text: string) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId: "msg_1" });
const limit = (status: string, resetsAt: number, more: object = {}) =>
  counts(120, {}, { "_claude/rateLimit": { status, resetsAt, isUsingOverage: false, unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: 1_798_132_709, status: "allowed" }, seven_day: { utilization: 0.4, resetsAt: UNTIL, status: "allowed" } }, ...more } });

const REFUSED = limit("rejected", UNTIL, { rateLimitType: "seven_day_sonnet", overageStatus: "rejected", overageDisabledReason: "org_level_disabled" });
const ALLOWED = limit("allowed", 1_798_132_709);
const SENTENCE = says("You've hit your Sonnet limit · resets Dec 27, 2:48pm (UTC)");
/** One of the session's own requests, answered: its context is counted as the message starts and as it ends. */
const ANSWERED = [counts(101), says("The build is green."), counts(120)];
/** The end of the turn it began by itself. */
const ENDED = counts(120, { cost: { amount: 0.0001, currency: "USD" } }, { "_claude/origin": { kind: "task-notification", producer: "session-task", runId: "0my1ofgwm" } });

/** The connection, once its CLI has said `updates` in a session. */
async function after(...updates: object[]) {
  let ask!: (line: string) => void;
  const asked = new Promise<string>((resolve) => (ask = resolve));
  let read!: () => void;
  const all = new Promise<void>((resolve) => (read = resolve));
  async function* lines() {
    const { id } = JSON.parse(await asked) as { id: number };
    yield JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: 1, agentCapabilities: {} } });
    for (const update of updates) yield JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } });
    // Asked for the next line, it has taken in the last.
    read();
  }
  const child = { pid: 1, writeLine: ask, lines, stderrLines: async function* () {}, exited: new Promise<number>(() => {}), endInput: () => {}, kill: () => {} };
  const connection = new CliConnection(CLAUDE, { cmd: [], env: {}, cwd: "/" }, "coder", () => child as never);
  await connection.open();
  await all;
  return connection;
}

/** What it then holds of a refusal there. */
const refusedAfter = async (...updates: object[]) => (await after(...updates)).refused.get("s1");

describe("a limit Claude Code's connector says as its CLI goes on by itself", () => {
  test("is the session's own where the limit's sentence is all it says after it", async () => {
    expect(await refusedAfter(REFUSED, SENTENCE, ENDED)).toEqual({ until: UNTIL * 1000, said: true });
    // Beside a helper on another model that is answered, and after a stretch that was itself.
    expect(await refusedAfter(...ANSWERED, ENDED, REFUSED, SENTENCE, ALLOWED, ENDED)).toEqual({ until: UNTIL * 1000, said: true });
  });

  test("is not where the session was answered after it: a helper's, refused before the agent's own words", async () => {
    expect(await refusedAfter(REFUSED, ...ANSWERED, ALLOWED, ENDED)).toBeUndefined();
  });

  test("nor where it says nothing more after it: a helper's, refused behind the agent's last words", async () => {
    expect(await refusedAfter(...ANSWERED, ENDED, REFUSED)).toEqual({ until: UNTIL * 1000, said: false });
  });

  test("nor where a helper is refused in the middle of the session's own message, whose end is counted as its start is", async () => {
    expect(await refusedAfter(counts(101), says("The build is green, "), REFUSED, says("and pushed."), counts(120), ENDED)).toBeUndefined();
  });

  test("nor by a word of the helper's own that follows it", async () => {
    expect(await refusedAfter(...ANSWERED, ENDED, REFUSED, { ...SENTENCE, _meta: { claudeCode: { parentToolUseId: "toolu_1" } } })).toEqual({ until: UNTIL * 1000, said: false });
  });

  test("stands where the session is refused again, its end said the once or anew; and is over once it is answered", async () => {
    expect(await refusedAfter(REFUSED, SENTENCE, ENDED, SENTENCE, ENDED)).toEqual({ until: UNTIL * 1000, said: true });
    expect(await refusedAfter(REFUSED, SENTENCE, ENDED, limit("rejected", UNTIL + 60))).toEqual({ until: (UNTIL + 60) * 1000, said: true });
    expect(await refusedAfter(REFUSED, SENTENCE, ENDED, ...ANSWERED, ENDED)).toBeUndefined();
  });

  test("goes with the session", async () => {
    const connection = await after(REFUSED, SENTENCE, ENDED);
    connection.end("s1");
    expect(connection.refused.size).toBe(0);
  });
});
