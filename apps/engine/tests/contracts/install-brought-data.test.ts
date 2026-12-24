/**
 * install.sh over a `.nouride/` that came from elsewhere (`# >>> home`): a container's folder, whose files are uid
 * 1000's, or a copy of another machine's, and the `.env` brought beside it (`# >>> env there`). The installer left both
 * to their old owner, so the daemon could not open its own database and the root helper refused each agent's folder
 * ("belongs to uid 1000, neither the agent's nor the service user's"). Run by `sh` with every command that changes an
 * owner stubbed, as nothing here may change one.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const INSTALL = readFileSync(join(import.meta.dir, "../../../../scripts/install.sh"), "utf8");
const BLOCK = INSTALL.slice(INSTALL.indexOf("# >>> home\n"), INSTALL.indexOf("# <<< home"));
const ENV_BLOCK = INSTALL.slice(INSTALL.indexOf("# >>> env there\n"), INSTALL.indexOf("# <<< env there"));
const PLACE_BLOCK = INSTALL.slice(INSTALL.indexOf("# >>> program place\n"), INSTALL.indexOf("# <<< program place"));

/** The step over a folder that is `owner`'s, for a service account that is uid 990; `null` is no folder there yet. */
function run(o: { owner: number | null; os?: string; asRoot?: boolean; chownFails?: boolean }): { calls: string[]; out: string; code: number | null } {
  // A `-h` in the folder's own name, as a random one has now and then: the stand-in for `chown` tells the flag from a path.
  const dir = mkdtempSync(join(tmpdir(), "nouride-brought-here-"));
  try {
    if (o.owner !== null) mkdirSync(join(dir, "srv/.nouride/data"), { recursive: true });
    const script = `set -eu
say() { echo "$*"; }; warn() { echo "! $*"; }
CALLS='${dir}/calls'; : >"$CALLS"
id() { if [ $# = 1 ]; then echo ${o.asRoot === false ? 1000 : 0}; else echo 990; fi; }
stat() { echo ${o.owner ?? 990}; }
install() { for last; do :; done; mkdir -p "$last"; echo "install $*" >>"$CALLS"; }
chown() { echo "chown $*" >>"$CALLS"; ${o.chownFails ? 'case " $* " in *" -h "*) return 1 ;; esac' : ":"}; }
getent() { return 2; }
OS=${o.os ?? "Linux"}; INSTALL_DIR='${dir}/srv'; SERVICE_USER=nouride; SERVICE_GROUP=nouride
${BLOCK}
echo finished`;
    const done = spawnSync("/bin/sh", ["-c", script], { encoding: "utf8" });
    return { calls: readFileSync(join(dir, "calls"), "utf8").replaceAll(dir, "").trim().split("\n"), out: (done.stdout + done.stderr).replaceAll(dir, ""), code: done.status };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The owner of the whole folder changed, links themselves and not what they point at. */
const GIVEN = "chown -R -h nouride:nouride /srv/.nouride";

describe("install.sh over a folder from elsewhere", () => {
  test("a container's folder is given to the service account, before anything in it is made", () => {
    const { calls, out, code } = run({ owner: 1000 });
    expect(code).toBe(0);
    expect(calls[0]).toBe(GIVEN);
    expect(out).toContain("/srv/.nouride was another account's: it is nouride's now");
  });

  test("this machine's own is not: each agent's folder in it is its own user's", () => {
    expect(run({ owner: 990 }).calls).not.toContain(GIVEN);
    expect(run({ owner: null }).calls).not.toContain(GIVEN);
  });

  test("what cannot be given is said, and the install goes on", () => {
    const { calls, out, code } = run({ owner: 1000, chownFails: true });
    expect(calls).toContain(GIVEN);
    expect(out).toContain("! not all of /srv/.nouride could be given to nouride");
    expect(out).not.toContain("it is nouride's now");
    expect(out).toContain("finished");
    expect(code).toBe(0);
  });

  test("never on a Mac, nor by an account that is not root: the install there is that account's own", () => {
    expect(run({ owner: 1000, os: "Darwin" }).calls).not.toContain(GIVEN);
    expect(run({ owner: 1000, asRoot: false }).calls).not.toContain(GIVEN);
  });
});

describe("install.sh where a container's folder is in the program's place", () => {
  /** An install folder holding `there`, each a folder when it ends in `/`; what the check says of it. */
  function place(there: string[]): { out: string; code: number | null; left: string[] } {
    const dir = mkdtempSync(join(tmpdir(), "nouride-brought-"));
    try {
      for (const name of there) {
        if (name.endsWith("/")) mkdirSync(join(dir, name), { recursive: true });
        else writeFileSync(join(dir, name), "");
      }
      const script = `set -eu
die() { echo "$*" >&2; exit 1; }
INSTALL_DIR='${dir}'
${PLACE_BLOCK}
echo went on`;
      const done = spawnSync("/bin/sh", ["-c", script], { encoding: "utf8" });
      return { out: (done.stdout + done.stderr).replaceAll(dir, "/srv/nouride"), code: done.status, left: readdirSync(dir).sort() };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("it is refused before anything is touched, with the name that makes it this install's data", () => {
    const { out, code, left } = place(["nouride/"]);
    expect(code).toBe(1);
    expect(out).toContain("/srv/nouride/nouride is a folder, where Nouride's program goes");
    expect(out).toContain("rename it to /srv/nouride/.nouride, and this install goes on with what it holds");
    expect(left).toEqual(["nouride"]);
  });

  test("beside data that is there already it is only in the way", () => {
    const { out, code } = place(["nouride/", ".nouride/"]);
    expect(code).toBe(1);
    expect(out).toContain("then move it out of /srv/nouride");
    expect(out).not.toContain("rename it");
  });

  test("a program there, or nothing, is an install like any other", () => {
    expect(place(["nouride", ".nouride/"])).toMatchObject({ out: "went on\n", code: 0 });
    expect(place([])).toMatchObject({ out: "went on\n", code: 0 });
  });

  test("it is asked before the release is fetched, and before the running daemon is stopped", () => {
    const at = INSTALL.indexOf("# >>> program place");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(INSTALL.indexOf('step "Fetching the release"'));
    expect(at).toBeLessThan(INSTALL.indexOf('step "Stopping the running daemon"'));
  });
});

/** The `.env` step, for a file the service account can read or not; `null` is no file there yet. */
function env(o: { readable: boolean | null; os?: string; asRoot?: boolean }): { calls: string; out: string; code: number | null } {
  const dir = mkdtempSync(join(tmpdir(), "nouride-brought-"));
  try {
    mkdirSync(join(dir, "srv"));
    if (o.readable !== null) writeFileSync(join(dir, "srv/.env"), "PORT=18299\n");
    const script = `set -eu
say() { echo "$*"; }
CALLS='${dir}/calls'; : >"$CALLS"
id() { echo ${o.asRoot === false ? 1000 : 0}; }
su() { echo "su $*" >>"$CALLS"; ${o.readable === false ? "return 1" : ":"}; }
chown() { echo "chown $*" >>"$CALLS"; }
install() { echo "install $*" >>"$CALLS"; }
OS=${o.os ?? "Linux"}; INSTALL_DIR='${dir}/srv'; SERVICE_USER=nouride; SERVICE_GROUP=nouride
${ENV_BLOCK}
echo finished`;
    const done = spawnSync("/bin/sh", ["-c", script], { encoding: "utf8" });
    return { calls: readFileSync(join(dir, "calls"), "utf8").replaceAll(dir, ""), out: (done.stdout + done.stderr).replaceAll(dir, ""), code: done.status };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("install.sh over an .env from elsewhere", () => {
  test("one the service account cannot read is given to it, asked as that account: root may read every file", () => {
    const { calls, out, code } = env({ readable: false });
    expect(code).toBe(0);
    expect(calls).toBe("su -s /bin/sh nouride -c test -r '/srv/.env'\nchown nouride:nouride /srv/.env\n");
    expect(out).toContain(".env was another account's, and nouride could not read it: it is nouride's now");
  });

  test("one it can read stays as its owner left it", () => {
    const { calls, out } = env({ readable: true });
    expect(calls).not.toContain("chown");
    expect(out).toContain(".env already there, left alone");
  });

  test("never on a Mac, nor by an account that is not root", () => {
    for (const { calls, out } of [env({ readable: false, os: "Darwin" }), env({ readable: false, asRoot: false })]) {
      expect(calls).toBe("");
      expect(out).toContain(".env already there, left alone");
    }
  });

  test("none there is made the service account's, as before", () => {
    const { calls, out } = env({ readable: null });
    expect(calls).toBe("install -o nouride -g nouride -m 600 /dev/null /srv/.env\n");
    expect(out).toContain("created /srv/.env (0600)");
  });
});
