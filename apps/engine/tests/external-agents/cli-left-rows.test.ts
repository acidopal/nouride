/**
 * What a coding CLI left running past its answer, said in the chat it was left in (`left-running.ts`, `leftIn`): a
 * download and a transcription Claude Code started in the background went on for minutes after its answer, and the chat
 * said nothing of them but the agent's "Working". Now each is a row for its chat while it runs: its line as the agent
 * wrote it, masked of every credential the CLI could have met, when it began, and which CLI runs it; gone once it ends.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandUnder } from "@nouride/runtime";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { LeftRunning } from "@/modules/external-agents/left-running.ts";
import { runningIn } from "@/modules/pipeline/running-here.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HERE = { agentId: "coder", gatewayId: "web:dashboard", chatId: "web-1" };
const ELSEWHERE = { agentId: "coder", gatewayId: "telegram:coder", chatId: "555" };
const CLI = { pid: 4242, row: { name: "Claude Code" } };
const BASE = 1_800_000_000_000;
/** A command begun `group` times ten seconds after BASE, so each falls in one prompt's time. */
const command = (group: number, line: string): CommandUnder => ({ group, line, startedAt: BASE + group * 10_000 });
/** A session's prompt that ran from `from` to `to` seconds after BASE, as the runner says it. */
const ran = (left: LeftRunning, key: string, from: number, to: number | null) => {
  left.promptStarted("coder", key, BASE + from * 1_000);
  if (to !== null) left.promptEnded("coder", key, BASE + to * 1_000);
};

describe("what a CLI's session left running, for its chat", () => {
  test("the commands that ran as its prompt ended and no other session had left; gone once each ends, or the CLI reports", () => {
    let now: CommandUnder[] = [command(11, "whisper talk.mp3")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|s1", 105, 115);
    left.note("coder|s1", HERE, CLI, BASE + 105_000);
    // Another chat's prompt ends with its own command running beside the first: each chat has its own.
    now = [command(11, "whisper talk.mp3"), command(12, "curl -O big.zip")];
    ran(left, "coder|s2", 118, 125);
    left.note("coder|s2", ELSEWHERE, CLI, BASE + 118_000);
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 0)).toEqual([{ ...command(11, "whisper talk.mp3"), agentId: "coder", cli: "Claude Code" }]);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0).map((one) => one.line)).toEqual(["curl -O big.zip"]);
    // A command the CLI runs now that no prompt left (its next prompt's own) is no chat's row.
    now = [command(11, "whisper talk.mp3"), command(12, "curl -O big.zip"), command(13, "ls")];
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 10_000).map((one) => one.group)).toEqual([11]);
    // Ended: gone from its chat at the next reading.
    now = [command(12, "curl -O big.zip")];
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 20_000)).toEqual([]);
    // The CLI said what came of the other: let go.
    left.reported("coder|s2");
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 30_000)).toEqual([]);
  });

  test("a command begun under one another chat left running, and one begun while a helper's prompt ran, are not this chat's", () => {
    // The DM's command, left running, starts a group of its own later, during the group's prompt: by its start alone
    // it was the group's. And a helper prompt's time was kept by nothing.
    const now: CommandUnder[] = [{ ...command(52, "worker --spawned"), aboveAt: BASE + 10_000 }, command(53, "make build")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|group", 515, 540);
    left.promptStarted("coder", "helper|1", BASE + 525_000);
    left.promptEnded("coder", "helper|1", BASE + 535_000);
    left.note("coder|group", ELSEWHERE, CLI, BASE + 515_000);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0)).toEqual([]);
    // Under one this prompt began itself: its own.
    const own: CommandUnder[] = [{ ...command(62, "worker --spawned"), aboveAt: BASE + 616_000 }];
    const mine = new LeftRunning(undefined, () => own.length, () => own);
    ran(mine, "coder|group", 615, 640);
    mine.note("coder|group", ELSEWHERE, CLI, BASE + 615_000);
    expect(mine.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0).map((one) => one.group)).toEqual([62]);
  });

  test("a command another chat's prompt began, while that prompt still runs, is not this chat's: nor one begun before this prompt", () => {
    // One CLI answers every chat of its agent. The DM's prompt starts a download in the background and goes on; the
    // group's prompt ends first: credited to it, the DM's command line and what it read showed in the group.
    let now: CommandUnder[] = [command(30, "curl https://reports.example/private?q=salary"), command(31, "tar xf both.tar"), command(5, "sleep 999")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|dm", 299, null);
    ran(left, "coder|group", 302, 320);
    left.note("coder|group", ELSEWHERE, CLI, BASE + 302_000);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0)).toEqual([]);
    // The DM's prompt ends with it running: the DM's row. One begun while both prompts ran is neither's.
    left.promptEnded("coder", "coder|dm", BASE + 330_000);
    left.note("coder|dm", HERE, CLI, BASE + 299_000);
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 10_000).map((one) => one.group)).toEqual([30]);
    // A command alone in its prompt's time is that prompt's.
    now = [...now, command(40, "whisper talk.mp3")];
    ran(left, "coder|group", 395, 410);
    left.note("coder|group", ELSEWHERE, CLI, BASE + 395_000);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 20_000).map((one) => one.group)).toEqual([40]);
  });

  test("read once in two seconds however often the chat asks, and nothing for a chat with nothing left", () => {
    let readings = 0;
    const left = new LeftRunning(undefined, () => 1, () => (readings += 1, [command(11, "sleep 90")]));
    const running = new Map([["coder", CLI]]);
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 0)).toEqual([]);
    expect(readings).toBe(0);
    ran(left, "coder|s1", 100, 115);
    left.note("coder|s1", HERE, CLI, BASE + 100_000);
    const before = readings;
    for (const at of [0, 500, 1_000, 1_999]) left.leftIn(running, HERE.gatewayId, HERE.chatId, at);
    expect(readings - before).toBe(1);
    left.leftIn(running, HERE.gatewayId, HERE.chatId, 2_000);
    expect(readings - before).toBe(2);
  });

  test("its line masked of what the CLI could have met, and cut to a line", () => {
    const dir = mkdtempSync(join(tmpdir(), "nouride-cli-left-"));
    dirs.push(dir);
    const service = new ExternalAgents({
      rows: () => [],
      workspaceDir: () => dir,
      secretsFor: () => ({}),
      sessions: { load: () => ({}), save: () => {} },
      knownSecrets: () => ({ HF_TOKEN: "hf_live_0123456789abcdef" }),
      commandsUnder: () => 1,
      commandsListed: () => [command(21, `curl -H "Authorization: Bearer hf_live_0123456789abcdef" https://huggingface.co/x ${"-o y ".repeat(80)}`)],
    } as never);
    (service as unknown as { running: Map<string, unknown> }).running.set("coder", CLI);
    service.promptRuns("coder", "coder|s1", BASE + 200_000, false);
    service.promptRuns("coder", "coder|s1", BASE + 215_000, true);
    service.leftRunning("coder|s1", HERE, BASE + 200_000);
    const [row] = service.leftIn(HERE.gatewayId, HERE.chatId);
    expect(row!.line).not.toContain("hf_live_0123456789abcdef");
    expect(row!.line.startsWith('curl -H "Authorization: Bearer ')).toBe(true);
    expect(row!.line.length).toBeLessThanOrEqual(200);
  });

  test("a row of its chat's strip and `/status`: the CLI's own, with no page and no stop, only for the chat's agents", () => {
    const left = [{ agentId: "coder", cli: "Claude Code", group: 11, line: "whisper talk.mp3", startedAt: 1_800_000_000_011 }];
    const { rows } = runningIn({ cliLeft: () => left }, { gatewayId: HERE.gatewayId, chatId: HERE.chatId, agents: ["coder"] });
    expect(rows).toEqual([{ id: "cli:coder:11", command: "whisper talk.mp3", startedAt: 1_800_000_000_011, kind: "command", agentId: "coder", cli: "Claude Code", stoppable: false }]);
    expect(runningIn({ cliLeft: () => left }, { gatewayId: HERE.gatewayId, chatId: HERE.chatId, agents: ["nova"] }).rows).toEqual([]);
  });
});
