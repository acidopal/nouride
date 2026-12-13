import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandsInPs, commandsListedUnder, commandsRunningUnder } from "../src/process-commands.ts";
import { withOwnProcessGroup } from "../src/process-group.ts";
import { eventually } from "./wait.ts";

const linux = process.platform === "linux";

/** Whether a child of `pid` has ended and is not reaped: state `Z`. */
function zombieUnder(pid: number): boolean {
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (fields[0] === "Z" && Number(fields[1]) === pid) return true;
    } catch {
      // Gone between the listing and the read.
    }
  }
  return false;
}


describe.skipIf(!linux)("the commands a process still runs", () => {
  test("a command in a session of its own is counted, one in the process's own session is not, and one that ended is gone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nouride-commands-"));
    const pidFile = join(dir, "own-session.pid");
    // As Claude Code runs a command in the background: a shell that leads its own session, under the process. Beside
    // it, a child in the process's own session — what a CLI holds for itself.
    const proc = Bun.spawn(withOwnProcessGroup(["sh", "-c", `sleep 30 & setsid sh -c 'echo $$ > ${pidFile}; exec sleep 30' & wait`]), { stdout: "ignore", stderr: "ignore" });
    try {
      await eventually(() => commandsRunningUnder(proc.pid) === 1, 4_000, "the command in its own session to be counted");
      const own = Number(readFileSync(pidFile, "utf8").trim());
      process.kill(own, "SIGKILL");
      await eventually(() => commandsRunningUnder(proc.pid) === 0, 4_000, "the ended command to be gone");
    } finally {
      process.kill(-proc.pid, "SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a command that ended, not reaped yet, runs no more", async () => {
    // A zombie keeps its line in /proc until its parent reaps it; counted, the CLI was never idle.
    const proc = Bun.spawn(withOwnProcessGroup(["sh", "-c", "setsid true & exec sleep 30"]), { stdout: "ignore", stderr: "ignore" });
    try {
      await eventually(() => zombieUnder(proc.pid), 4_000, "the ended command to be a zombie");
      expect(commandsRunningUnder(proc.pid)).toBe(0);
    } finally {
      process.kill(-proc.pid, "SIGKILL");
    }
  });

  test("a process with nothing under it, or none at all, runs no command", () => {
    expect(commandsRunningUnder(2_147_483_000)).toBe(0);
  });
});

describe.skipIf(linux)("the commands a process still runs, off Linux", () => {
  test("are not read: none is counted", () => {
    expect(commandsRunningUnder(process.pid)).toBe(0);
  });
});

describe.skipIf(!linux)("what such a command is", () => {
  test("its line as the agent wrote it, out of the shell Claude Code wraps it in, and when it began", async () => {
    const before = Date.now();
    // As Claude Code runs one: a shell in a session of its own that reads its snapshot, then evals the command.
    const wrapped = String.raw`true 2>/dev/null || true && eval 'sleep 31 && echo '\''done'\''' < /dev/null && pwd -P >| /dev/null`;
    // Under a process as a CLI is: `sh` here, with the shell beside it in a session of its own.
    const proc = Bun.spawn(withOwnProcessGroup(["sh", "-c", 'setsid bash -c "$W" & wait']), { env: { ...process.env, W: wrapped }, stdout: "ignore", stderr: "ignore" });
    try {
      await eventually(() => commandsListedUnder(proc.pid).length === 1, 4_000, "the command in its own session to be listed");
      const [command] = commandsListedUnder(proc.pid);
      expect(command!.line).toBe("sleep 31 && echo 'done'");
      expect(command!.startedAt).toBeGreaterThanOrEqual(before - 1_500);
      expect(command!.startedAt).toBeLessThanOrEqual(Date.now() + 1_500);
    } finally {
      // Its own session's shell first: the process's group does not hold it.
      for (const one of commandsListedUnder(proc.pid)) process.kill(-one.group, "SIGKILL");
      process.kill(-proc.pid, "SIGKILL");
    }
  });
});

describe("what macOS answers", () => {
  test("a command is one leading its own group with the process up its parents; its line and start read from `ps`", () => {
    const listing = [
      "  500     1   500 Ss   Sun Dec 13 14:00:00 2026 claude --acp",
      "  510   500   500 S    Sun Dec 13 14:00:05 2026 node helper.js",
      "  520   500   520 Ss   Sun Dec 13 14:01:00 2026 /bin/zsh -c source /Users/x/.claude/shell-snapshots/snap.sh && eval 'whisper talk.mp3 --model small' < /dev/null && pwd -P >| /tmp/claude-1-cwd",
      "  521   520   520 S    Sun Dec 13 14:01:00 2026 whisper talk.mp3 --model small",
      "  530   520   530 Z    Sun Dec 13 14:01:02 2026 (true)",
      "  600     1   600 Ss   Sun Dec 13 13:00:00 2026 /usr/sbin/sshd",
    ].join("\n");
    expect(commandsInPs(listing, 500)).toEqual([{ group: 520, line: "whisper talk.mp3 --model small", startedAt: new Date("Sun Dec 13 14:01:00 2026").getTime() }]);
    expect(commandsInPs(listing, 600)).toEqual([]);
    expect(commandsInPs("", 500)).toEqual([]);
    // One a command left running began later, a group of its own: when that command began, beside its own start.
    const spawned = `${listing}\n  540   521   540 Ss   Sun Dec 13 14:05:00 2026 worker --spawned`;
    expect(commandsInPs(spawned, 500).find((one) => one.group === 540)).toEqual({ group: 540, line: "worker --spawned", startedAt: new Date("Sun Dec 13 14:05:00 2026").getTime(), aboveAt: new Date("Sun Dec 13 14:01:00 2026").getTime() });
  });
});
