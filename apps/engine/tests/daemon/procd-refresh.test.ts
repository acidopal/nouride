/**
 * OpenWrt's init script follows an update, as the privileged systemd unit does: a daemon that is root writes this
 * version's script once the update has confirmed itself, keeps the one it replaces, and `doctor` says a script that
 * is behind.
 *
 * An update replaced the binary and never the script, so a box kept the guard, the respawn limits and the stop
 * timeout of the release that flashed it. Nothing rewrote it and nothing compared it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { procdScriptChecks } from "@/cli/commands/doctor-root.ts";
import { markPendingUpdate } from "@/modules/update/confirm.ts";
import { refreshInstalledUnit } from "@/service/drift.ts";
import { installedProcdParams, procdInitScript, procdScriptDue, refreshProcdScript, type ProcdParams } from "@/service/procd.ts";
import { GUARD_STARTS } from "@/service/update-guard.ts";

let root = "";
let dir = "";
let script = "";
const said: { message: string; data: Record<string, unknown> }[] = [];
const log = { info: (message: string, data: Record<string, unknown>) => void said.push({ message, data }), warn: (message: string, data: Record<string, unknown>) => void said.push({ message, data }) };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "nouride-procd-refresh-"));
  dir = join(root, "opt", "nouride");
  script = join(root, "etc", "init.d", "nouride");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, "etc", "init.d"), { recursive: true });
  said.length = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const params = (): ProcdParams => ({ execStart: `${dir}/nouride start`, workingDir: dir });
/**
 * A box's script as an earlier release wrote it: a guard that put back fewer parts, procd's own five seconds to stop,
 * and a respawn limit of its own. The same shape, and none of what later releases wrote into it.
 */
const flashedBefore = (of: ProcdParams) =>
  procdInitScript(of)
    .replace(/for f in [^;]*; do/, "for f in nouride; do")
    .replace(/^\tprocd_set_param term_timeout 45\n/m, "")
    .replace("respawn 3600 5 5", "respawn 300 5 5");
const install = (text: string) => {
  writeFileSync(script, text);
  chmodSync(script, 0o755);
};

describe("reading an init script back", () => {
  test("gives what it was written with, so only what the template changed is a difference", () => {
    for (const of of [params(), { ...params(), env: { PORT: "18300", NOURIDE_LOG: "debug" } }]) {
      expect(installedProcdParams(procdInitScript(of))).toEqual(of);
      expect(procdScriptDue(procdInitScript(of))).toBeNull();
      // An older one reads back the same, and what is due is this version's for the same command, directory and environment.
      expect(installedProcdParams(flashedBefore(of))).toEqual(of);
      expect(procdScriptDue(flashedBefore(of))).toEqual({ expected: procdInitScript(of), workingDir: dir });
    }
  });

  test("the older script this is tested against really is older: its guard, its stop and its respawn differ", () => {
    const [older, ours] = [flashedBefore(params()), procdInitScript(params())];
    expect(older).not.toBe(ours);
    expect(older).not.toContain("term_timeout");
    expect(ours).toContain("procd_set_param term_timeout 45");
    expect(ours).toContain("respawn 3600 5 5");
  });

  test("a script that is not ours is nobody's to rewrite: one with no supervisor declared, one that starts something else", () => {
    const flasher = `#!/bin/sh /etc/rc.common\nSTART=99\nUSE_PROCD=1\nstart_service() {\n\tprocd_open_instance\n\tprocd_set_param command ${dir}/nouride start\n\tprocd_set_param env HOME=/root\n\tprocd_close_instance\n}\n`;
    expect(installedProcdParams(flasher)).toBeNull();
    expect(installedProcdParams(procdInitScript(params()).replace("NOURIDE_SERVICE_KIND=procd", "NOURIDE_SERVICE_KIND=other"))).toBeNull();
    expect(installedProcdParams("")).toBeNull();
    expect(procdScriptDue(flasher)).toBeNull();
    expect(procdScriptDue(null)).toBeNull();
  });
});

describe("after an update has confirmed itself", () => {
  test("as root, an older script of ours is replaced by this version's, still to run, and the one it replaces is kept beside the install", async () => {
    const older = flashedBefore(params());
    install(older);
    expect(await refreshProcdScript(log, { script, root: true })).toBe(true);
    expect(readFileSync(script, "utf8")).toBe(procdInitScript(params()));
    // procd runs the file: one written without its mode is a service that never starts again.
    expect(statSync(script).mode & 0o777).toBe(0o755);
    // Kept where `nouride service install` writes the script, not among the init scripts: every file there is a service.
    expect(readFileSync(join(dir, "nouride.init.previous"), "utf8")).toBe(older);
    expect(existsSync(`${script}.previous`)).toBe(false);
    expect(said).toHaveLength(1);
    expect(said[0]!.message).toBe("the init script was rewritten for this version");
    // Said with when it applies: nothing is restarted for it.
    expect(String(said[0]!.data.hint)).toContain("procd reads it at the next boot");
    // A second time there is nothing to do, and the kept copy is still the older one.
    expect(await refreshProcdScript(log, { script, root: true })).toBe(false);
    expect(readFileSync(join(dir, "nouride.init.previous"), "utf8")).toBe(older);
  });

  test("the script it writes is one procd can run: its command starts the daemon, and its guard puts the previous build back", async () => {
    const daemon = (build: string) => `#!/bin/sh\necho "${build} $1" >> "${dir}/started"\n`;
    writeFileSync(join(dir, "nouride"), daemon("NEW"));
    chmodSync(join(dir, "nouride"), 0o755);
    mkdirSync(join(dir, ".nouride-previous"));
    writeFileSync(join(dir, ".nouride-previous", "nouride"), daemon("OLD"));
    chmodSync(join(dir, ".nouride-previous", "nouride"), 0o755);
    install(flashedBefore(params()));
    await refreshProcdScript(log, { script, root: true });
    const command = /procd_set_param command \/bin\/sh -c '([^']*)'/.exec(readFileSync(script, "utf8"))![1]!;
    markPendingUpdate(dir, { from: "0.7.8", to: "v0.7.9" });
    for (let i = 0; i <= GUARD_STARTS; i++) spawnSync("sh", ["-c", command], { encoding: "utf8" });
    expect(readFileSync(join(dir, "started"), "utf8").trim().split("\n").at(-1)).toBe("OLD start");
  });

  test("and nothing else is: a current script, somebody else's, none at all, or as any other user", async () => {
    install(procdInitScript(params()));
    expect(await refreshProcdScript(log, { script, root: true })).toBe(false);
    const theirs = "#!/bin/sh /etc/rc.common\nstart_service() { :; }\n";
    install(theirs);
    expect(await refreshProcdScript(log, { script, root: true })).toBe(false);
    expect(readFileSync(script, "utf8")).toBe(theirs);
    rmSync(script);
    expect(await refreshProcdScript(log, { script, root: true })).toBe(false);
    // A daemon that is not root cannot write it, and does not try.
    const older = flashedBefore(params());
    install(older);
    expect(await refreshProcdScript(log, { script, root: false })).toBe(false);
    expect(readFileSync(script, "utf8")).toBe(older);
    expect(existsSync(join(dir, "nouride.init.previous"))).toBe(false);
    expect(said).toEqual([]);
  });

  test("what boot calls once an update has confirmed brings the script up where there is no unit", async () => {
    install(flashedBefore(params()));
    expect(await refreshInstalledUnit(log, { unit: join(root, "etc", "systemd", "system", "nouride.service"), script, root: true })).toBe(true);
    expect(readFileSync(script, "utf8")).toBe(procdInitScript(params()));
    expect(await refreshInstalledUnit(log, { unit: join(root, "etc", "systemd", "system", "nouride.service"), script, root: true })).toBe(false);
  });
});

describe("doctor", () => {
  test("says a script of ours that is behind, with how it comes up and when procd reads it; and nothing of one that is current or not ours", () => {
    const [check, ...more] = procdScriptChecks(flashedBefore(params()));
    expect(more).toEqual([]);
    expect(check).toMatchObject({ level: "warn", message: "service script: /etc/init.d/nouride was written by an older version" });
    expect(check!.hint).toContain("rewritten after the next confirmed update");
    expect(check!.hint).toContain("/etc/init.d/nouride restart");
    expect(procdScriptChecks(procdInitScript(params()))).toEqual([]);
    expect(procdScriptChecks("#!/bin/sh /etc/rc.common\n")).toEqual([]);
    expect(procdScriptChecks(null)).toEqual([]);
  });
});
