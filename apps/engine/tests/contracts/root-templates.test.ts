/**
 * The templates of what root installs (`packages/isolation/root/set/`), held to what they are copies of, and the file
 * of a machine's values held to the units it was written beside.
 *
 * After an update the root helper writes the daemon's unit, its own two and the `nouride` launcher from a release's
 * signed templates and the values install.sh recorded. So what install.sh installs and what the helper writes later
 * must be one text: a template that drifted from the script's own copy would have the first update rewrite a unit
 * nobody changed, or leave one behind and say it was current.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAEMON_UNIT_TEMPLATE, FACTS_FILE, factsOf, helperUnits, renderTemplate, type Facts } from "@nouride/isolation";
import { FACTS_NAME, helperFiles } from "@/service/facts.ts";
import { systemdUnit, type UnitParams } from "@/service/unit.ts";
import { guardScript } from "@/service/update-guard.ts";

const ROOT = join(import.meta.dir, "../../../..");
const SET = join(ROOT, "packages/isolation/root/set");
const INSTALL = readFileSync(join(ROOT, "scripts/install.sh"), "utf8");
const template = (name: string) => readFileSync(join(SET, name), "utf8");

/** The file read as the helper reads it (`facts.rs`): `name=value` a line, a name written again a list. */
function parseFacts(text: string): Facts {
  const facts = new Map<string, string[]>();
  for (const line of text.split("\n")) {
    const match = /^([a-z_]+)=(.*)$/.exec(line);
    if (match) facts.set(match[1]!, [...(facts.get(match[1]!) ?? []), match[2]!]);
  }
  return facts;
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HELPER = { user: "nouride", group: "nouride", folders: { workspace: "/srv/nouride/.nouride/workspace", reads: ["/srv/nouride/.nouride/agents", "/srv/nouride/.nouride/data/jobs"], credentials: "/srv/nouride/.nouride/agents/shared/.credentials" } };
const PARAMS: UnitParams = { execStart: "/srv/nouride/nouride start", workingDir: "/srv/nouride", user: "nouride", env: { PORT: "18254" }, envFile: "/srv/nouride/.env", keyFile: "/etc/nouride/nouride.env", memoryHighBytes: 1717986918, tmpSizeBytes: 536870912, agentUsers: true, serviceHome: "/home/nouride" };

describe("the daemon's unit template", () => {
  test("carries the update guard as the engine writes it, for whichever directory the values name", () => {
    const line = DAEMON_UNIT_TEMPLATE.split("\n").find((text) => text.startsWith("ExecStartPre="));
    expect(line).toBe(`ExecStartPre=-/bin/sh -c '${guardScript("@GUARD_DIR@").replace(/\$/g, "$$$$")}'`);
  });

  test("is the file the helper is given, and names no value the unit's own values do not have", () => {
    expect(template("nouride.service.in")).toBe(DAEMON_UNIT_TEMPLATE);
    // Every combination that keeps a different set of lines: none names a value left unrecorded.
    for (const privileged of [false, true]) for (const systemdVersion of [undefined, 243, 257]) for (const agentUsers of [false, true]) {
      const unit = systemdUnit({ ...PARAMS, privileged, agentUsers, ...(systemdVersion ? { systemdVersion } : {}) });
      expect(unit).not.toMatch(/@[A-Z_]+@/);
      expect(unit).toContain("\nUser=nouride\n");
    }
  });
});

describe("the launcher's template", () => {
  test("is install.sh's own launcher, written with the same account, directory and home", () => {
    const start = INSTALL.indexOf("cat > /usr/local/bin/nouride <<LAUNCHER\n");
    const end = INSTALL.indexOf("\nLAUNCHER\n", start);
    expect(start).toBeGreaterThan(-1);
    const heredoc = INSTALL.slice(start, end + "\nLAUNCHER\n".length).replace("cat > /usr/local/bin/nouride", "cat");
    const keyFile = /^SYSTEM_KEY_FILE=(\S+)$/m.exec(INSTALL)?.[1];
    const written = spawnSync("/bin/sh", ["-c", `SERVICE_USER=svc\nINSTALL_DIR='/opt/nouride'\nAGENT_HOME_FOR_LAUNCHER=/opt/nouride/.nouride/home\nSYSTEM_KEY_FILE=${keyFile}\n${heredoc}`], { encoding: "utf8" });
    expect(written.status).toBe(0);
    expect(renderTemplate(template("nouride.launcher.in"), factsOf({ user: "svc", dir: "/opt/nouride", agent_home: "/opt/nouride/.nouride/home" }))).toBe(written.stdout);
  });
});

describe("the file of this machine's values", () => {
  test("writes back the units it was written beside: the daemon's and the helper's two, from the templates alone", () => {
    const files = helperFiles({ ...PARAMS, systemdVersion: 252 }, HELPER);
    const facts = parseFacts(files[FACTS_NAME]!);
    // The systemd is the one the helper finds when it writes, never one recorded.
    expect(facts.has("systemd")).toBe(false);
    const found = new Map([...facts, ["systemd", ["252"]]]);
    expect(renderTemplate(DAEMON_UNIT_TEMPLATE, found)).toBe(systemdUnit({ ...PARAMS, systemdVersion: 252 }));
    for (const [name, text] of Object.entries(helperUnits(HELPER))) {
      expect(renderTemplate(template(`${name}.in`), found)).toBe(text);
      expect(files[name]).toBe(text);
    }
    // And the launcher's, which names the account, the directory and the agents' HOME.
    expect(renderTemplate(template("nouride.launcher.in"), found)).toContain("bin='/srv/nouride/nouride'");
  });

  test("on a later systemd the same values write the unit that systemd is due", () => {
    const facts = parseFacts(helperFiles({ ...PARAMS, systemdVersion: 252 }, HELPER)[FACTS_NAME]!);
    const later = renderTemplate(DAEMON_UNIT_TEMPLATE, new Map([...facts, ["systemd", ["257"]]]));
    expect(later).toBe(systemdUnit({ ...PARAMS, systemdVersion: 257 }));
    expect(later).toContain("ProtectControlGroups=private");
  });
});

describe("install.sh puts what the service account wrote where only root writes", () => {
  const block = INSTALL.slice(INSTALL.indexOf("# >>> root copies\n"), INSTALL.indexOf("# <<< root copies"));
  const fn = block.slice(block.indexOf("  from_service() {"), block.indexOf("\n  }\n") + "\n  }\n".length);

  /** `from_service` run on a file here, with `su` a stand-in that records who was asked and runs the command. */
  function copied(source: string): { status: number | null; asked: string; into: string; out: string } {
    const dir = mkdtempSync(join(tmpdir(), "nouride-root-copies-"));
    dirs.push(dir);
    const into = join(dir, "roots-copy");
    const script = `set -eu\ndie() { echo "died: $*"; exit 1; }\nchown() { :; }\nsu() { echo "$*" > '${dir}/asked'; shift 4; /bin/sh -c "$1"; }\nSERVICE_USER=nouride\n${fn}\nfrom_service '${source}' '${into}' 644`;
    const done = spawnSync("/bin/sh", ["-c", script], { encoding: "utf8" });
    const asked = spawnSync("cat", [join(dir, "asked")], { encoding: "utf8" }).stdout;
    return { status: done.status, asked, into, out: done.stdout + done.stderr };
  }

  test("read as the account and written as root: never root following what the account left in the file's name", () => {
    const dir = mkdtempSync(join(tmpdir(), "nouride-root-source-"));
    dirs.push(dir);
    writeFileSync(join(dir, FACTS_NAME), "user=nouride\n", { mode: 0o600 });
    const done = copied(join(dir, FACTS_NAME));
    expect(done.status).toBe(0);
    expect(done.asked.trim()).toBe(`-s /bin/sh nouride -c cat '${join(dir, FACTS_NAME)}'`);
    expect(readFileSync(done.into, "utf8")).toBe("user=nouride\n");
    expect(statSync(done.into).mode & 0o777).toBe(0o644);
  });

  test("a file the account cannot give stops the install, and leaves nothing half-written in root's place", () => {
    const done = copied("/nonexistent/nouride.install.conf");
    expect(done.status).toBe(1);
    expect(done.out).toContain("died: could not read /nonexistent/nouride.install.conf as nouride");
    expect(spawnSync("ls", [join(done.into, "..")], { encoding: "utf8" }).stdout.trim()).toBe("asked");
  });

  test("the daemon's unit, the helper's two and the values file all go that way, and none is copied by root", () => {
    const whole = INSTALL.slice(INSTALL.indexOf("# >>> root copies\n"), INSTALL.indexOf("systemctl enable nouride-run.socket"));
    for (const name of ["nouride.service", FACTS_NAME, "nouride-run.socket", "nouride-run@.service"]) expect(whole).toContain(`from_service "$INSTALL_DIR/${name}" `);
    expect(whole).toContain(`from_service "$INSTALL_DIR/${FACTS_NAME}" ${FACTS_FILE} 644`);
    expect(whole).not.toMatch(/^\s*cp /m);
  });
});
