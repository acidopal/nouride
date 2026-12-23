/**
 * What a coding CLI left running past its answer, said in the chat it was left in (`left-running.ts`, `leftIn`): a
 * download and a transcription Claude Code started in the background went on for minutes after its answer, and the chat
 * said nothing of them but the agent's "Working". Now each is a row for its chat while it runs: its line as the agent
 * wrote it, masked of every credential the CLI could have met, when it began, and which CLI runs it; gone once it ends.
 *
 * And everything left running, whichever conversation it was left in (`leftNow`): what an agent's background jobs are
 * counted from and Helpers lists. A mission's and an ask's commands were in the number and on no page, and so was a
 * command of a turn's still at work.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandUnder } from "@nouride/runtime";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { LeftRunning } from "@/modules/external-agents/left-running.ts";
import type { OwnChat } from "@/modules/external-agents/own-words.ts";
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

/** A prompt ended with something running, as the runner says it: `chat` the agent's own, null for an ask or a mission. */
const noted = (left: LeftRunning, key: string, chat: OwnChat | null, before = 0) => left.note("coder", key, { cli: CLI, chat, before });

describe("what a CLI's session left running, for its chat", () => {
  test("the commands that ran as its prompt ended and no other session had left; gone once each ends, or the CLI reports", () => {
    let now: CommandUnder[] = [command(11, "whisper talk.mp3")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|s1", 105, 115);
    noted(left, "coder|s1", HERE);
    // Another chat's prompt ends with its own command running beside the first: each chat has its own.
    now = [command(11, "whisper talk.mp3"), command(12, "curl -O big.zip")];
    ran(left, "coder|s2", 118, 125);
    noted(left, "coder|s2", ELSEWHERE);
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 0)).toEqual([{ ...command(11, "whisper talk.mp3"), agentId: "coder", cli: "Claude Code" }]);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0).map((one) => one.line)).toEqual(["curl -O big.zip"]);
    // A command the CLI runs now that no prompt left (its next prompt's own) is no chat's row.
    now = [command(11, "whisper talk.mp3"), command(12, "curl -O big.zip"), command(13, "ls")];
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 10_000).map((one) => one.group)).toEqual([11]);
    // Ended: gone from its chat at the next reading.
    now = [command(12, "curl -O big.zip")];
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 20_000)).toEqual([]);
    // The CLI goes on by itself with it still running: what it says is of something else, and the row stays.
    left.wentOn("coder", "coder|s2", BASE + 200_000);
    left.reported("coder|s2", CLI, 30_000);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 30_000).map((one) => one.group)).toEqual([12]);
    expect(left.has("coder|s2")).toBe(true);
    // It ended, and the CLI says what came of it: let go.
    now = [];
    left.reported("coder|s2", CLI, 40_000);
    expect(left.has("coder|s2")).toBe(false);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 40_000)).toEqual([]);
  });

  test("a command left running where another ended meanwhile: as many run as before, and it is its chat's all the same", () => {
    const now = [command(12, "make build")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    ran(left, "coder|s1", 115, 125);
    // One ran as the prompt began, and one runs at its end: counted alone, nothing seemed left.
    noted(left, "coder|s1", HERE, 1);
    expect(left.has("coder|s1")).toBe(true);
    expect(left.leftIn(new Map([["coder", CLI]]), HERE.gatewayId, HERE.chatId, 0).map((one) => one.group)).toEqual([12]);
  });

  test("a command begun while a helper's prompt ran is not this chat's", () => {
    const now: CommandUnder[] = [command(53, "make build")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|group", 515, 540);
    left.promptStarted("coder", "helper|1", BASE + 525_000);
    left.promptEnded("coder", "helper|1", BASE + 535_000);
    noted(left, "coder|group", ELSEWHERE);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0)).toEqual([]);
  });

  test("a command another session's CLI began going on by itself is not this chat's; its own is, once a turn took that up", () => {
    // Between prompts Claude Code goes on by itself where something it left running ended, and runs commands then: with
    // another chat at a prompt meanwhile, they were that chat's.
    const now: CommandUnder[] = [command(71, "curl https://reports.example/private?q=salary")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|group", 700, null);
    left.wentOn("coder", "coder|dm", BASE + 709_000);
    left.wentOn("coder", "coder|dm", BASE + 712_000);
    left.promptEnded("coder", "coder|group", BASE + 720_000);
    noted(left, "coder|group", ELSEWHERE);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0)).toEqual([]);
    // Alone at it, the session its CLI went on in is whose it is, though it began before the turn that took it up did.
    const alone = new LeftRunning(undefined, () => now.length, () => now);
    alone.wentOn("coder", "coder|dm", BASE + 709_000);
    alone.promptStarted("coder", "coder|dm", BASE + 715_000);
    alone.promptEnded("coder", "coder|dm", BASE + 730_000);
    noted(alone, "coder|dm", HERE, 1);
    expect(alone.leftIn(running, HERE.gatewayId, HERE.chatId, 0).map((one) => one.group)).toEqual([71]);
  });

  test("a prompt of hours knows at its end which command began beside another's, though that one ended an hour ago and more", () => {
    const now: CommandUnder[] = [command(1, "make build")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const hour = 60 * 60;
    ran(left, "coder|dm", 0, null);
    ran(left, "coder|group", 5, 20);
    // A prompt an hour and a half on drops what nothing at work can need again.
    ran(left, "coder|other", 1.5 * hour, 1.5 * hour + 5);
    left.promptEnded("coder", "coder|dm", BASE + 3 * hour * 1_000);
    noted(left, "coder|dm", HERE);
    expect(left.leftIn(new Map([["coder", CLI]]), HERE.gatewayId, HERE.chatId, 0)).toEqual([]);
  });

  test("a command another chat's prompt began, while that prompt still runs, is not this chat's: nor one begun before this prompt", () => {
    // One CLI answers every chat of its agent. The DM's prompt starts a download in the background and goes on; the
    // group's prompt ends first: credited to it, the DM's command line and what it read showed in the group.
    let now: CommandUnder[] = [command(30, "curl https://reports.example/private?q=salary"), command(31, "tar xf both.tar"), command(5, "sleep 999")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    const running = new Map([["coder", CLI]]);
    ran(left, "coder|dm", 299, null);
    ran(left, "coder|group", 302, 320);
    noted(left, "coder|group", ELSEWHERE);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 0)).toEqual([]);
    // The DM's prompt ends with it running: the DM's row. One begun while both prompts ran is neither's.
    left.promptEnded("coder", "coder|dm", BASE + 330_000);
    noted(left, "coder|dm", HERE);
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 10_000).map((one) => one.group)).toEqual([30]);
    // A command alone in its prompt's time is that prompt's.
    now = [...now, command(40, "whisper talk.mp3")];
    ran(left, "coder|group", 395, 410);
    noted(left, "coder|group", ELSEWHERE);
    expect(left.leftIn(running, ELSEWHERE.gatewayId, ELSEWHERE.chatId, 20_000).map((one) => one.group)).toEqual([40]);
  });

  test("read once in two seconds however often the chat asks, and nothing for a chat with nothing left", () => {
    let readings = 0;
    const left = new LeftRunning(undefined, () => 1, () => (readings += 1, [command(11, "sleep 90")]));
    const running = new Map([["coder", CLI]]);
    expect(left.leftIn(running, HERE.gatewayId, HERE.chatId, 0)).toEqual([]);
    expect(readings).toBe(0);
    ran(left, "coder|s1", 100, 115);
    noted(left, "coder|s1", HERE);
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
    service.promptRuns("coder", "coder|s1", BASE + 200_000, false, HERE);
    service.promptRuns("coder", "coder|s1", BASE + 215_000, true);
    service.leftRunning("coder", "coder|s1", { cli: CLI, chat: HERE, before: 0 });
    // In its chat's strip, and on Helpers.
    for (const [row] of [service.leftIn(HERE.gatewayId, HERE.chatId), service.leftNow(), service.leftNow("coder")]) {
      expect(row!.line).not.toContain("hf_live_0123456789abcdef");
      expect(row!.line.startsWith('curl -H "Authorization: Bearer ')).toBe(true);
      expect(row!.line.length).toBeLessThanOrEqual(200);
    }
    expect(service.leftNow("another")).toEqual([]);
  });

  test("a row of its chat's strip and `/status`: the CLI's own, with no page and no stop, only for the chat's agents", () => {
    const left = [{ agentId: "coder", cli: "Claude Code", group: 11, line: "whisper talk.mp3", startedAt: 1_800_000_000_011 }];
    const { rows } = runningIn({ cliLeft: () => left }, { gatewayId: HERE.gatewayId, chatId: HERE.chatId, agents: ["coder"] });
    expect(rows).toEqual([{ id: "cli:coder:11", command: "whisper talk.mp3", startedAt: 1_800_000_000_011, kind: "command", agentId: "coder", cli: "Claude Code", stoppable: false }]);
    expect(runningIn({ cliLeft: () => left }, { gatewayId: HERE.gatewayId, chatId: HERE.chatId, agents: ["nova"] }).rows).toEqual([]);
  });
});

describe("everything the CLIs left running, wherever", () => {
  const MISSION = { agentId: "coder", gatewayId: "mission", chatId: "msn_1" };
  const running = new Map([["coder", CLI]]);
  /** The rows by what they are and where, as a page would list them. */
  const rows = (left: LeftRunning, now = 0) => left.leftNow(running, now).map((one) => [one.helper ?? one.group, one.place?.chatId ?? null]);

  test("a command a mission's or an ask's prompt left running too, in the conversation it was left in, and no chat owed a word of it", () => {
    let now = [command(11, "bun test --watch")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    left.promptStarted("coder", "coder|m1", BASE + 105_000, MISSION);
    left.promptEnded("coder", "coder|m1", BASE + 115_000);
    noted(left, "coder|m1", null);
    expect(left.leftNow(running, 0)).toEqual([{ ...command(11, "bun test --watch"), agentId: "coder", cli: "Claude Code", place: MISSION }]);
    // The strip of a chat is what its own sessions left, as before; and a restart has nobody to tell.
    expect(left.leftIn(running, MISSION.gatewayId, MISSION.chatId, 0)).toEqual([]);
    expect(left.has("coder|m1")).toBe(false);
    now = [];
    expect(rows(left, 10_000)).toEqual([]);
  });

  test("not a command of a turn's still at its prompt: that turn is what is at work; its row once the prompt left it running", () => {
    let now = [command(9, "vite preview"), command(11, "bun install")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    left.promptStarted("coder", "coder|s1", BASE + 85_000, HERE);
    left.promptEnded("coder", "coder|s1", BASE + 95_000);
    noted(left, "coder|s1", HERE);
    left.promptStarted("coder", "coder|s1", BASE + 105_000, HERE);
    // The one an earlier prompt left is listed while the next one works.
    expect(rows(left)).toEqual([[9, HERE.chatId]]);
    // The turn's own ended with it: read again at once, not from what was listed a moment ago.
    now = [command(9, "vite preview")];
    left.promptEnded("coder", "coder|s1", BASE + 112_000);
    noted(left, "coder|s1", HERE, 2);
    expect(rows(left)).toEqual([[9, HERE.chatId]]);
    now = [command(9, "vite preview"), command(12, "bun install")];
    left.promptStarted("coder", "coder|s1", BASE + 118_000, HERE);
    left.promptEnded("coder", "coder|s1", BASE + 125_000);
    noted(left, "coder|s1", HERE, 1);
    expect(rows(left)).toEqual([[9, HERE.chatId], [12, HERE.chatId]]);
  });

  test("one that may be either of two sessions' is listed with no conversation; one with no start waits for the prompt at work to end", () => {
    const now: CommandUnder[] = [command(11, "make build"), { group: 14, line: "sleep 99", startedAt: null }];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    left.promptStarted("coder", "coder|s1", BASE + 100_000, HERE);
    left.promptStarted("coder", "coder|s2", BASE + 101_000, ELSEWHERE);
    left.promptEnded("coder", "coder|s1", BASE + 115_000);
    noted(left, "coder|s1", HERE);
    expect(rows(left)).toEqual([]);
    left.promptEnded("coder", "coder|s2", BASE + 116_000);
    noted(left, "coder|s2", ELSEWHERE);
    expect(rows(left)).toEqual([[11, null], [14, null]]);
  });

  test("a helper of the CLI's own at work, in its session's conversation, and not the commands it runs beside it", () => {
    let now = [command(9, "vite preview")];
    let sessions: [string, { id: string; title: string; startedAt: number }[]][] = [["m1", [{ id: "a", title: "Read the logs", startedAt: BASE + 105_000 }]]];
    const helpers = { sessions: () => sessions, get running() { return sessions.length; } };
    const cli = new Map([["coder", { ...CLI, helpers }]]);
    const left = new LeftRunning(undefined, () => now.length, () => now);
    left.promptStarted("coder", "coder|m1", BASE + 100_000, MISSION);
    left.promptEnded("coder", "coder|m1", BASE + 110_000);
    now = [command(9, "vite preview"), command(12, "grep -r error")];
    const listed = (at: number) => left.leftNow(cli, at).map((one) => [one.helper ?? one.group, one.line, one.place?.chatId ?? null]);
    // One begun before the helper is nobody's that is known, and is no work of the helper's.
    expect(listed(0)).toEqual([[9, "vite preview", null], ["a", "Read the logs", "msn_1"]]);
    sessions = [];
    now = [];
    expect(listed(10_000)).toEqual([]);
  });

  test("a CLI that is gone has none, and one started again knows nothing of the last one's", () => {
    const now = [command(11, "make build")];
    const left = new LeftRunning(undefined, () => now.length, () => now);
    left.promptStarted("coder", "coder|s1", BASE + 105_000, HERE);
    left.promptEnded("coder", "coder|s1", BASE + 115_000);
    noted(left, "coder|s1", HERE);
    expect(left.leftNow(new Map([["coder", { ...CLI, pid: undefined }]]), 0)).toEqual([]);
    left.ended("coder");
    expect(rows(left, 10_000)).toEqual([[11, null]]);
    expect(left.has("coder|s1")).toBe(false);
  });
});
