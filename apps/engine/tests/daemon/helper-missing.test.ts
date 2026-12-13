/**
 * Where an install runs each agent as its own user, the root helper is the wall, and nothing stands in for it: with the
 * helper not answering at boot, agents' commands ran as the daemon's own user, which reaches every agent's folder and
 * every person's folder given to any of them, with nothing said. Now no agent's command runs, and why is said. And the
 * helper is asked whether it answers, never taken to be there because its socket file is; and a kernel that lets an
 * agent hard-link a file it cannot read into its own folder is named by `doctor`.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asItsAgent, putAsAgent, runAgentCommandsThrough } from "@nouride/runtime";
import { settleAgentUsers } from "@/boot/agent-users.ts";
import { keptFolders } from "@/boot/kept-folders.ts";
import { agentUsersChecks } from "@/cli/commands/doctor-isolation.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { helperAnswers } from "@/service/drift.ts";

const dirs: string[] = [];
afterEach(() => {
  runAgentCommandsThrough(null);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), "nouride-helper-missing-"));
  dirs.push(dir);
  return dir;
};

describe("the helper not answering at boot", () => {
  const boot = (unitHasAgentUsers: boolean) => {
    const config = structuredClone(DEFAULT_CONFIG);
    const root = folder();
    config.daemon.dataDir = join(root, "data");
    config.daemon.workspaceDir = join(root, "workspace");
    return settleAgentUsers({ config, kept: keptFolders(config), agent: () => undefined, find: async () => ({ users: null, reason: "nouride-run.socket is not answering" }), unitHasAgentUsers: async () => unitHasAgentUsers });
  };

  test("on an install whose unit runs each agent as its own user: no agent's command runs, and why is said", async () => {
    await boot(true);
    expect(() => asItsAgent(["true"], "nouva", "/")).toThrow("this install runs each agent as its own user, and the root helper did not answer when Nouride started (nouride-run.socket is not answering)");
    expect(() => putAsAgent("nouva", "/tmp/x")).toThrow("no agent's command runs");
    // The daemon's own commands run as before.
    expect(asItsAgent(["true"], undefined, "/")).toEqual({ cmd: ["true"], cwd: "/" });
  });

  test("on an install with no agents of their own users (a container, a Mac, a source checkout): as the daemon's own user, as before", async () => {
    await boot(false);
    expect(asItsAgent(["true"], "nouva", "/")).toEqual({ cmd: ["true"], cwd: "/" });
    expect(putAsAgent("nouva", "/tmp/x")).toBeNull();
  });
});

describe("whether the helper is there", () => {
  test("it is asked, over its socket: a socket file left behind with no helper answering is not it", async () => {
    const dir = folder();
    const socket = join(dir, "nouride-run.sock");
    writeFileSync(socket, "");
    const answering = join(dir, "answering");
    const failing = join(dir, "failing");
    writeFileSync(answering, "#!/bin/sh\n[ \"$1\" = info ] && echo 'nouride-run 0.8.64' && exit 0\nexit 1\n", { mode: 0o755 });
    writeFileSync(failing, "#!/bin/sh\necho 'cannot connect' >&2\nexit 1\n", { mode: 0o755 });
    expect(await helperAnswers(socket, answering)).toBe(true);
    expect(await helperAnswers(socket, failing)).toBe(false);
    expect(await helperAnswers(join(dir, "none.sock"), answering)).toBe(false);
  });
});

describe("hard links to what an agent cannot read", () => {
  test("`doctor` says so where the kernel allows them, and nothing where it refuses them or cannot say", () => {
    const finding = { users: { through: "socket" as const, binary: "/x", socket: "/y", folders: { workspace: "/w", reads: [], credentials: "" } }, reason: "found" };
    const lines = (hardlinks: boolean | null) => agentUsersChecks(finding, { expected: true, landlock: "auto", hardlinks }).map((check) => check.message);
    expect(lines(false).some((line) => line.startsWith("fs.protected_hardlinks is 0"))).toBe(true);
    expect(lines(true).some((line) => line.includes("protected_hardlinks"))).toBe(false);
    expect(lines(null).some((line) => line.includes("protected_hardlinks"))).toBe(false);
  });
});
