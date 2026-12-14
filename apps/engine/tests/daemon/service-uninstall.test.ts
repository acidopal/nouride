/**
 * `nouride service uninstall` names every part of an install that is root's, as root's commands in the order that is
 * safe: the program first (stopped, then its units, then what they started), then, apart, what it knew and the
 * accounts that own it.
 *
 * It printed three lines for the daemon's unit. Followed, they left the root helper and its units, the package
 * service, the launcher, root's folder, two groups, a user for each agent and the service account on the machine.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findInstalled, uninstallPlan } from "@/service/uninstall.ts";
import { procdInitScript } from "@/service/procd.ts";
import { systemdUnit } from "@/service/unit.ts";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A machine's tree under a folder of the test's: the files named, each with its text. */
function machine(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "nr-uninstall-"));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const DIR = "/opt/nouride";
const PASSWD = [
  "root:x:0:0:root:/root:/bin/bash",
  `nouride:x:997:997::${DIR}/.nouride/home:/usr/sbin/nologin`,
  "nr-nova:x:61001:61001:nouride agent nova:/opt/nouride/.nouride/workspace/private/nova:/usr/sbin/nologin",
  "nr-claude:x:61002:61002:nouride agent claude:/opt/nouride/.nouride/workspace/private/claude:/usr/sbin/nologin",
  // A removed agent's user, kept so its number is never given again: the install's too.
  "nr-gone-998:x:998:998:nouride removed agent old:/nonexistent:/usr/sbin/nologin",
  // Named like an agent's and made by somebody else: never this install's to remove.
  "nr-backup:x:1500:1500:Backup robot:/home/nr-backup:/bin/bash",
  "mira:x:1000:1000:Mira:/home/mira:/bin/bash",
].join("\n");
const GROUP = ["root:x:0:", "nouride:x:997:mira", "nr-agents:x:996:nouride,nr-nova,nr-claude", "nr-creds:x:995:nr-nova", "mira:x:1000:"].join("\n");
const UNIT = systemdUnit({ execStart: `${DIR}/nouride start`, workingDir: DIR, user: "nouride", agentUsers: true });

/** Everything install.sh leaves on a machine with systemd, the helper and system packages on. */
const WHOLE: Record<string, string> = {
  "/etc/passwd": PASSWD,
  "/etc/group": GROUP,
  "/etc/systemd/system/nouride.service": UNIT,
  "/etc/systemd/system/nouride.service.d/60-folders.conf": "[Service]\n",
  "/etc/systemd/system/nouride.service.d/30-own.conf": "[Service]\n",
  "/etc/systemd/system/nouride-run.socket": "[Socket]\n",
  "/etc/systemd/system/nouride-run@.service": "[Service]\n",
  "/etc/systemd/system/nouride-pkg.socket": "[Socket]\n",
  "/etc/systemd/system/nouride-pkg@.service": "[Service]\n",
  "/usr/local/lib/nouride-run/nouride-run": "",
  "/usr/local/lib/nouride-pkg/nouride-pkg": "",
  "/usr/local/sbin/nouride-pkg": "",
  "/usr/local/bin/nouride": "#!/bin/sh\n",
  "/etc/nouride/install.conf": "user=nouride\n",
  "/etc/nouride/nouride.env": "NOURIDE_ENCRYPTION_KEY=x\n",
  "/var/lib/nouride-run/folders": "",
  [`${DIR}/.nouride/config.toml`]: "",
};

const without = (files: Record<string, string>, ...gone: string[]) => Object.fromEntries(Object.entries(files).filter(([path]) => !gone.some((one) => path.startsWith(one))));
const planOf = async (files: Record<string, string>, kind: "systemd" | "procd" = "systemd") => uninstallPlan(await findInstalled(kind, machine(files)));

describe("nouride service uninstall", () => {
  test("a whole install: every part root made, the program stopped before its units go and its units before what they start", async () => {
    const plan = await planOf(WHOLE);
    expect(plan.program).toEqual([
      "sudo systemctl disable --now nouride",
      "sudo systemctl disable --now nouride-run.socket",
      "sudo systemctl stop 'nouride-run@*.service'",
      "sudo systemctl disable --now nouride-pkg.socket",
      "sudo systemctl stop 'nouride-pkg@*.service'",
      "sudo rm /etc/systemd/system/nouride.service /etc/systemd/system/nouride-run.socket /etc/systemd/system/nouride-run@.service /etc/systemd/system/nouride-pkg.socket /etc/systemd/system/nouride-pkg@.service",
      "sudo rm -r /etc/systemd/system/nouride.service.d",
      "sudo systemctl daemon-reload",
      "sudo rm -r /usr/local/lib/nouride-run",
      "sudo rm -r /usr/local/lib/nouride-pkg",
      "sudo rm /usr/local/sbin/nouride-pkg",
      "sudo rm /usr/local/bin/nouride",
      // The values only: the key beside them is not the program's to take.
      "sudo rm /etc/nouride/install.conf",
    ]);
    // What a person's data is in, and who owns it, is a second decision: the files before the accounts.
    expect(plan.forGood).toEqual([
      "sudo rm -r /opt/nouride",
      "sudo rm -r /etc/nouride",
      "sudo rm -r /var/lib/nouride-run",
      "sudo userdel nr-nova",
      "sudo userdel nr-claude",
      "sudo userdel nr-gone-998",
      "sudo groupdel nr-agents",
      "sudo groupdel nr-creds",
      "sudo userdel nouride",
      "sudo sh -c 'getent group nouride >/dev/null && groupdel nouride'",
    ]);
    const kept = plan.kept.join("\n");
    for (const named of ["/opt/nouride:", "/etc/nouride/nouride.env: the secret store's key", "cannot be read again", "/var/lib/nouride-run:", "nr-nova, nr-claude, nr-gone-998", "nr-agents and nr-creds", "the account nouride the daemon ran as, and its group"]) expect(kept).toContain(named);
    // The rights given on a person's folders are Nouride's to take back, while it still runs.
    expect(plan.before).toContain("nouride agent folder rm <id> <path>");
    // Nothing of the program is removed after the data, and no command touches an account nobody here made.
    const all = [...plan.program, ...plan.forGood].join("\n");
    expect(all).not.toContain("nr-backup");
    expect(all).not.toContain("mira");
    expect(all).not.toMatch(/userdel root|groupdel root/);
  });

  test("the daemon is stopped before the helper, and nothing is removed before everything is stopped", async () => {
    const { program } = await planOf(WHOLE);
    const first = (part: string) => program.findIndex((command) => command.includes(part));
    expect(first("disable --now nouride")).toBe(0);
    expect(first("disable --now nouride")).toBeLessThan(first("nouride-run.socket"));
    const stops = program.map((command, at) => (/systemctl (disable|stop)/.test(command) ? at : -1)).filter((at) => at >= 0);
    const removes = program.map((command, at) => (/ rm /.test(command) ? at : -1)).filter((at) => at >= 0);
    expect(Math.max(...stops)).toBeLessThan(Math.min(...removes));
    // systemd is told after the last unit is gone and before the programs are.
    expect(first("daemon-reload")).toBeGreaterThan(first("nouride.service.d"));
    expect(first("daemon-reload")).toBeLessThan(first("/usr/local/lib/nouride-run"));
  });

  test("system packages never turned on: nothing of the package service is named", async () => {
    const plan = await planOf(without(WHOLE, "/etc/systemd/system/nouride-pkg", "/usr/local/lib/nouride-pkg", "/usr/local/sbin/nouride-pkg"));
    expect([...plan.program, ...plan.forGood].join("\n")).not.toContain("nouride-pkg");
    expect(plan.program).toContain("sudo rm /etc/systemd/system/nouride.service /etc/systemd/system/nouride-run.socket /etc/systemd/system/nouride-run@.service");
  });

  test("a person's own account the daemon ran as is left, and said so; one nobody signs in to goes, whatever its home", async () => {
    // An install from before the agents' HOME was the account's home: still the installer's account.
    const older = await planOf({ ...WHOLE, "/etc/passwd": PASSWD.replace(`${DIR}/.nouride/home`, "/home/nouride") });
    expect(older.forGood).toContain("sudo userdel nouride");
    // Installed to run as a person's own account, who signs in to it.
    const files = { ...WHOLE, "/etc/systemd/system/nouride.service": systemdUnit({ execStart: `${DIR}/nouride start`, workingDir: DIR, user: "mira", agentUsers: true }) };
    const plan = await planOf(files);
    expect(plan.forGood.join("\n")).not.toMatch(/userdel (mira|nouride)\b/);
    expect(plan.forGood).toContain("sudo userdel nr-nova");
    expect(plan.kept.join("\n")).toContain("the account mira is a person's own, and is left as it is");
  });

  test("a machine dedicated to the agent, its daemon root: the unit, the helper's copy and the launcher, and never root's account", async () => {
    const files = {
      // Root with no shell to sign in with, as a locked-down board has it: still nobody's to remove.
      "/etc/passwd": "root:x:0:0:root:/root:/usr/sbin/nologin\n",
      "/etc/group": "root:x:0:\n",
      "/etc/systemd/system/nouride.service": systemdUnit({ execStart: `${DIR}/nouride start`, workingDir: DIR, user: "root", privileged: true }),
      "/usr/local/lib/nouride-run/nouride-run": "",
      "/usr/local/bin/nouride": "",
      [`${DIR}/.nouride/config.toml`]: "",
    };
    const plan = await planOf(files);
    expect(plan.program).toEqual(["sudo systemctl disable --now nouride", "sudo rm /etc/systemd/system/nouride.service", "sudo systemctl daemon-reload", "sudo rm -r /usr/local/lib/nouride-run", "sudo rm /usr/local/bin/nouride"]);
    expect(plan.forGood).toEqual(["sudo rm -r /opt/nouride"]);
    expect(plan.before).toBeNull();
    expect(plan.kept.join("\n")).not.toContain("account");
  });

  test("root's folder goes whole with the program where it holds no key", async () => {
    const plan = await planOf(without(WHOLE, "/etc/nouride/nouride.env"));
    expect(plan.program).toContain("sudo rm -r /etc/nouride");
    expect(plan.program).not.toContain("sudo rm /etc/nouride/install.conf");
    expect(plan.forGood).not.toContain("sudo rm -r /etc/nouride");
  });

  test("OpenWrt: the init script stopped, disabled and removed, by root with no sudo, then the install directory apart", async () => {
    const files = {
      "/etc/passwd": "root:x:0:0:root:/root:/bin/ash\nnr-nova:x:61001:61001:nouride agent nova:/x:/bin/false\n",
      // A unit of another init on the same disk is not this install's.
      "/etc/systemd/system/nouride.service": UNIT,
      "/etc/init.d/nouride": procdInitScript({ execStart: `${DIR}/nouride start`, workingDir: DIR }),
      "/usr/local/lib/nouride-run/nouride-run": "",
      "/usr/local/bin/nouride": "",
      [`${DIR}/.nouride/config.toml`]: "",
    };
    const plan = await planOf(files, "procd");
    expect(plan.program).toEqual(["/etc/init.d/nouride stop", "/etc/init.d/nouride disable", "rm /etc/init.d/nouride", "rm -r /usr/local/lib/nouride-run", "rm /usr/local/bin/nouride"]);
    expect(plan.forGood).toEqual(["rm -r /opt/nouride"]);
  });

  test("a machine with no install: nothing is printed to run", async () => {
    const plan = await planOf({ "/etc/passwd": "root:x:0:0:root:/root:/bin/bash\n", "/etc/group": "root:x:0:\n" });
    expect(plan).toEqual({ before: null, program: [], kept: [], forGood: [] });
  });
});
