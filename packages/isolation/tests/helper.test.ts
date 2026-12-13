/**
 * What boot decides about agents' users, from what it can read — and the client's command line it then puts in
 * front of every agent's command.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clientPrefix, findAgentUsers, madeCommand, madeOf, grantCommand, grantOf, groupsCommand, listCommand, listOf, HELPER_BINARY, HELPER_SOCKET, helperUnits, lookCommand, lookOf, putCommand, removalOf, removeCommand, revokeCommand, revokeOf } from "../src/index.ts";

const FOLDERS = {
  workspace: "/srv/nouride/.nouride/workspace",
  reads: ["/srv/nouride/.nouride/agents", "/srv/nouride/.nouride/jobs"] as [string, string],
  credentials: "/srv/nouride/.nouride/credentials",
};
const INFO = `version=0.1.0\nprotocol=1\nworkspace=${FOLDERS.workspace}\nreads=${FOLDERS.reads.join(":")}\ncredentials=${FOLDERS.credentials}\nlandlock=abi 4\n`;

const facts = (over: Partial<Parameters<typeof findAgentUsers>[0]> = {}) => ({
  platform: "linux",
  inContainer: false,
  root: false,
  folders: FOLDERS,
  binaryPresent: true,
  socketPresent: true,
  info: async () => ({ exitCode: 0, stdout: INFO, stderr: "" }),
  ...over,
});

const answering = (text: string) => async () => ({ exitCode: 0, stdout: text, stderr: "" });

describe("where agents' commands run", () => {
  test("through the socket, where the helper answers for these folders", async () => {
    const found = await findAgentUsers(facts());
    expect(found.users).toEqual({ through: "socket", binary: HELPER_BINARY, socket: HELPER_SOCKET, folders: FOLDERS });
    expect({ version: found.version, landlock: found.landlock }).toEqual({ version: "0.1.0", landlock: "abi 4" });
    expect(found.reason).toContain("its own user");
  });

  test("in the client itself where the daemon is root — a Box — with no socket to ask", async () => {
    const found = await findAgentUsers(facts({ root: true, socketPresent: false }));
    expect(found.users).toEqual({ through: "local", binary: HELPER_BINARY, folders: FOLDERS });
  });

  test("beside the daemon, with the reason, wherever the helper cannot be had or serves other folders", async () => {
    const cases: [Parameters<typeof findAgentUsers>[0], string][] = [
      [facts({ platform: "darwin" }), "not Linux"],
      [facts({ inContainer: true }), "the container is the boundary"],
      [facts({ binaryPresent: false }), "is not installed"],
      [facts({ socketPresent: false }), "nouride-run.socket is not running"],
      [facts({ info: async () => ({ exitCode: 125, stdout: "", stderr: "nouride-run: refused" }) }), "did not answer as one should (nouride-run: refused)"],
      [facts({ info: answering(INFO.replace("protocol=1", "protocol=2")) }), "speaks protocol 2"],
      [facts({ info: answering(INFO.replace(FOLDERS.workspace, "/elsewhere")) }), "serves the workspace /elsewhere"],
      [facts({ info: answering(INFO.replace(`reads=${FOLDERS.reads.join(":")}`, `reads=${FOLDERS.reads[0]}`)) }), "this config names /srv/nouride/.nouride/agents, /srv/nouride/.nouride/jobs"],
      [facts({ info: answering(INFO.replace(`credentials=${FOLDERS.credentials}`, "credentials=/old")) }), "the credentials directory /old"],
    ];
    for (const [input, reason] of cases) {
      const found = await findAgentUsers(input);
      expect({ users: found.users, reason: found.reason.includes(reason) ? reason : found.reason }).toEqual({ users: null, reason });
      expect(found.reason).toContain("run as the daemon's user");
    }
  });
});

describe("the client's command line", () => {
  const users = { through: "socket" as const, binary: HELPER_BINARY, socket: HELPER_SOCKET, folders: FOLDERS };

  test("names the socket, the agent, where it starts, where its pid goes and what Landlock gives back — then the command", () => {
    expect(clientPrefix(users, "nouva", { cwd: "/w/shared", pidFile: "/tmp/p.pid", landlock: "auto", writable: ["/srv/project"] })).toEqual([
      HELPER_BINARY, "exec", "--socket", HELPER_SOCKET, "--agent", "nouva", "--cwd", "/w/shared", "--pid-file", "/tmp/p.pid", "--landlock", "auto", "--writable", "/srv/project", "--",
    ]);
    expect(groupsCommand(users, "nouva", ["nr-creds"])).toEqual([HELPER_BINARY, "groups", "--socket", HELPER_SOCKET, "--agent", "nouva", "--group", "nr-creds"]);
  });

  test("a deleted agent's user is removed by the helper's `remove`, and its answer read for what it did", () => {
    expect(removeCommand(users, "nouva")).toEqual([HELPER_BINARY, "remove", "--socket", HELPER_SOCKET, "--agent", "nouva"]);
    expect(removalOf({ exitCode: 0, stdout: "removed left=0\n", stderr: "" })).toEqual({ how: "removed", left: 0 });
    expect(removalOf({ exitCode: 0, stdout: "removed left=3\n", stderr: "" })).toEqual({ how: "removed", left: 3 });
    expect(removalOf({ exitCode: 0, stdout: "absent\n", stderr: "" })).toEqual({ how: "absent" });
    // A helper an earlier release installed does not know the operation; its client, older still, prints its usage.
    expect(removalOf({ exitCode: 125, stdout: "", stderr: "nouride-run: no such operation: remove\n" })).toEqual({ how: "old" });
    expect(removalOf({ exitCode: 2, stdout: "", stderr: "usage: nouride-run serve ...\n" })).toEqual({ how: "old" });
    // Any other refusal is said with its reason, and never read as done.
    expect(removalOf({ exitCode: 125, stdout: "", stderr: "nouride-run: a user named nr-nouva exists that nouride did not make, so it is left as it is\n" })).toEqual({
      how: "refused",
      why: "a user named nr-nouva exists that nouride did not make, so it is left as it is",
    });
    expect(removalOf({ exitCode: 0, stdout: "something else\n", stderr: "" })).toEqual({ how: "refused", why: "something else" });
    expect(removalOf({ exitCode: null, stdout: "", stderr: "" })).toEqual({ how: "refused", why: "exit null" });
  });

  test("a person's folder is given, taken back and looked for by the helper, and each answer read for what it did", () => {
    expect(grantCommand(users, "nouva", "/home/peb/projects", false)).toEqual([HELPER_BINARY, "grant", "--socket", HELPER_SOCKET, "--agent", "nouva", "--", "/home/peb/projects"]);
    expect(grantCommand(users, "nouva", "/home/peb/photos", true)).toEqual([HELPER_BINARY, "grant", "--socket", HELPER_SOCKET, "--agent", "nouva", "--read-only", "--", "/home/peb/photos"]);
    expect(revokeCommand(users, "nouva", "/srv/data").slice(-4)).toEqual(["--agent", "nouva", "--", "/srv/data"]);
    // Where the person says a moved folder is now, or that it is gone.
    expect(revokeCommand(users, "nouva", "/srv/data", { at: "/srv/data 2026" }).slice(-6)).toEqual(["--agent", "nouva", "--now-at", "/srv/data 2026", "--", "/srv/data"]);
    expect(revokeCommand(users, "nouva", "/srv/data", { gone: true }).slice(-5)).toEqual(["--agent", "nouva", "--gone", "--", "/srv/data"]);
    expect(revokeCommand(users, "nouva", "/mnt/usb/photos", { driveGone: true }).slice(-5)).toEqual(["--agent", "nouva", "--drive-gone", "--", "/mnt/usb/photos"]);
    expect(lookCommand(users, "nouva", "/home/peb/projects/app/x.ts")[1]).toBe("look");

    expect(grantOf({ exitCode: 0, stdout: "given changed=12 left=1\nfolder=/home/peb/my projects\n", stderr: "" })).toEqual({
      how: "given",
      folder: "/home/peb/my projects",
      changed: 12,
      left: 1,
      replaced: [],
    });
    expect(grantOf({ exitCode: 0, stdout: "opens changed=3 left=0\nfolder=/srv/data\nreplaced=/srv/data/a\nreplaced=/srv/data/b\n", stderr: "" })).toEqual({
      how: "opens",
      folder: "/srv/data",
      changed: 3,
      left: 0,
      replaced: ["/srv/data/a", "/srv/data/b"],
    });
    expect(grantOf({ exitCode: 125, stdout: "", stderr: "nouride-run: /home/peb is peb's whole home: name the folder inside it the agent needs.\n" })).toEqual({
      how: "refused",
      why: "/home/peb is peb's whole home: name the folder inside it the agent needs.",
    });
    // An earlier release's helper does not know the operation.
    expect(grantOf({ exitCode: 125, stdout: "", stderr: "nouride-run: no such operation: grant\n" })).toEqual({ how: "old" });
    expect(grantOf({ exitCode: 0, stdout: "given changed=1 left=0\n", stderr: "" }).how).toBe("refused");

    expect(revokeOf({ exitCode: 0, stdout: "revoked changed=4 left=0 stuck=0\n", stderr: "" })).toEqual({ how: "revoked", stuck: 0 });
    // What it could not hand over is said, and the helper keeps the grant for it.
    expect(revokeOf({ exitCode: 0, stdout: "revoked changed=4 left=3 stuck=2\n", stderr: "" })).toEqual({ how: "revoked", stuck: 2 });
    // Found where it went; not found, nothing changed.
    expect(revokeOf({ exitCode: 0, stdout: "revoked changed=4 left=0 stuck=0\nat=/home/peb/old projects\n", stderr: "" })).toEqual({ how: "revoked", stuck: 0, at: "/home/peb/old projects" });
    expect(revokeOf({ exitCode: 0, stdout: "moved\n", stderr: "" })).toEqual({ how: "moved" });
    // On a drive not connected: never said to be moved, nor let go.
    expect(revokeOf({ exitCode: 0, stdout: "offline\n", stderr: "" })).toEqual({ how: "offline" });
    // Stopped before it answered: not a refusal, since the helper may have gone on and given it.
    expect(grantOf({ exitCode: null, stdout: "", stderr: "" })).toEqual({ how: "unknown" });
    expect(listCommand(users, "nouva")).toEqual([HELPER_BINARY, "list", "--socket", HELPER_SOCKET, "--agent", "nouva"]);
    expect(listOf({ exitCode: 0, stdout: "given\trw\t/home/peb/projects\ngiven\tr\t/home/peb/my photos\tstuck=3\ngiven\trw\t/srv/data\tmoved\ngiven\trw\t/mnt/nas/photos\toffline\n", stderr: "" })).toEqual({
      how: "list",
      given: [
        { path: "/home/peb/projects", access: "rw", stuck: 0, moved: false, offline: false },
        { path: "/home/peb/my photos", access: "r", stuck: 3, moved: false, offline: false },
        { path: "/srv/data", access: "rw", stuck: 0, moved: true, offline: false },
        { path: "/mnt/nas/photos", access: "rw", stuck: 0, moved: false, offline: true },
      ],
    });
    expect(revokeOf({ exitCode: 0, stdout: "absent\n", stderr: "" })).toEqual({ how: "absent" });
    // An agent made again: what a removal left refusing it let go; a helper of an earlier release keeps nothing to let go.
    expect(madeCommand(users, "nouva")).toEqual([HELPER_BINARY, "made", "--socket", HELPER_SOCKET, "--agent", "nouva"]);
    expect(madeOf({ exitCode: 0, stdout: "made\n", stderr: "" })).toEqual({ how: "made" });
    expect(madeOf({ exitCode: 2, stdout: "", stderr: "nouride-run: no such operation: made" })).toEqual({ how: "old" });
    expect(madeOf({ exitCode: 1, stdout: "", stderr: "nouride-run: the helper's lock for nouva: busy" })).toEqual({ how: "refused", why: "the helper's lock for nouva: busy" });
    expect(lookOf({ exitCode: 0, stdout: "folder=/home/peb/projects/app\nhas=-\n", stderr: "" })).toEqual({ how: "folder", folder: "/home/peb/projects/app", has: null });
    expect(lookOf({ exitCode: 0, stdout: "folder=/home/peb/photos 2026\nhas=r\n", stderr: "" })).toEqual({ how: "folder", folder: "/home/peb/photos 2026", has: "r" });
  });

  test("a file the daemon writes for an agent is the helper's `put`, run as that agent", () => {
    const line = putCommand(users, "nouva", "/w/shared/notes.md", { landlock: "off", writable: [] });
    expect(line.slice(-4)).toEqual([HELPER_BINARY, "put", "--to", "/w/shared/notes.md"]);
    expect(line.slice(0, 6)).toEqual([HELPER_BINARY, "exec", "--socket", HELPER_SOCKET, "--agent", "nouva"]);
  });

  test("a root daemon's client is the helper itself, with the folders and root as the service user", () => {
    const local = { through: "local" as const, binary: HELPER_BINARY, folders: FOLDERS };
    expect(clientPrefix(local, "nouva", { pidFile: "/tmp/p.pid", landlock: "off", writable: [] })).toEqual([
      HELPER_BINARY, "exec", "--local", "--workspace", FOLDERS.workspace, "--reads", FOLDERS.reads[0], "--reads", FOLDERS.reads[1], "--credentials", FOLDERS.credentials,
      "--service-user", "root", "--agent", "nouva", "--pid-file", "/tmp/p.pid", "--landlock", "off", "--",
    ]);
  });
});

describe("the helper's units", () => {
  test("serve the config's folders, and only the daemon's group may connect", () => {
    const units = helperUnits({ user: "nouride", group: "nouride", folders: FOLDERS });
    expect(Object.keys(units)).toEqual(["nouride-run.socket", "nouride-run@.service"]);
    expect(units["nouride-run.socket"]).toContain("SocketGroup=nouride\nSocketMode=0660\nAccept=yes");
    expect(units["nouride-run@.service"]).toContain(
      `ExecStart=${HELPER_BINARY} serve --workspace ${FOLDERS.workspace} --reads ${FOLDERS.reads[0]} --reads ${FOLDERS.reads[1]} --credentials ${FOLDERS.credentials} --service-user nouride`,
    );
    // The command is this unit's child: what the daemon's unit held its commands to, held here.
    expect(units["nouride-run@.service"]).toContain("RestrictNamespaces=mnt\nRestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK");
    // The escape tests run the helper with exactly the unit's capabilities: a run as full root passed while a unit short
    // of two refused every command (CAP_SYS_CHROOT to enter the daemon's mount namespace, CAP_FSETID for setgid folders).
    const unit = /^CapabilityBoundingSet=(.*)$/m.exec(units["nouride-run@.service"]!)![1]!.split(" ");
    const escape = readFileSync(join(import.meta.dir, "../root/nouride-run/tests/escape.rs"), "utf-8");
    const tested = /const HELPER_CAPS: &\[&str\] = &\[([^\]]*)\]/.exec(escape)![1]!.match(/"([a-z_]+)"/g)!.map((cap) => `CAP_${cap.slice(1, -1).toUpperCase()}`);
    expect(tested).toEqual(unit);
    expect(unit).toContain("CAP_SYS_CHROOT");
    expect(unit).toContain("CAP_FSETID");
    // The folder tests too: a grant enters PID 1's view of the files with exactly these.
    const folders = readFileSync(join(import.meta.dir, "../root/nouride-run/tests/folders.rs"), "utf-8");
    const granted = /const HELPER_CAPS: &str = "-all,([^"]*)"/.exec(folders)![1]!.split(",").map((cap) => `CAP_${cap.slice(1).toUpperCase()}`);
    expect(granted).toEqual(unit);
    // Where it records what it gave: its own, made by systemd.
    expect(units["nouride-run@.service"]).toContain("StateDirectory=nouride-run\nStateDirectoryMode=0700");
    // What it changes as root is writable to it, and nothing else but /etc.
    expect(units["nouride-run@.service"]).toContain(`ReadWritePaths=/etc -${FOLDERS.workspace} -${FOLDERS.reads.join(" -")} -${FOLDERS.credentials}`);
  });
});
