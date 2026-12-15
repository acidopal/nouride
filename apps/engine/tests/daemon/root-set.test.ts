/**
 * What root installed, brought to the release an install carries by asking the root helper (`service/root-set.ts`).
 *
 * An update swaps what the service account owns and never what root put in place, so a box ran a newer daemon against
 * an older helper and units until a person ran the installer as root. The helper brings them up itself now; this holds
 * when the daemon asks it to (never while an update is still to confirm itself, never when a later release installed
 * what is there), and that whatever is left behind is said: by `/health`, `nouride doctor` and `nouride update`.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROTOCOL_LEVEL, type AgentUsersFinding } from "@nouride/isolation";
import type { DaemonContext } from "@/commons/context.ts";
import { rootSetChecks } from "@/cli/commands/doctor-isolation.ts";
import { buildHealth } from "@/modules/web/health.ts";
import { HELPER_BEHIND_HINT, helperBehindSaid, noteHelperBehind, RERUN_INSTALLER } from "@/service/helper-drift.ts";
import { bringRootSet, rootSetAfterUpdate, rootSetAskedBy, rootSetSaid, rootSetThrough } from "@/service/root-set.ts";
import { PENDING_FILE } from "@/service/update-guard.ts";

const USERS = { through: "socket" as const, binary: "/nowhere/nouride-run", socket: "/nowhere/nouride-run.sock", folders: { workspace: "/w", reads: [], credentials: "/c" } };
const HELPER = "/usr/local/lib/nouride-run/nouride-run";
const UNIT = "/etc/systemd/system/nouride-run@.service";
const DAEMON_UNIT = "/etc/systemd/system/nouride.service";

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });
const CURRENT = ok(`release carried=0.9.1 installed=0.9.1\nstate current\ncurrent ${UNIT}\ncurrent ${HELPER}\n`);
const BEHIND = ok(`release carried=0.9.1 installed=0.9.0\nstate behind\nbehind ${UNIT}\ncurrent ${DAEMON_UNIT}\nbehind ${HELPER}\n`);
const INSTALLED = ok(`release carried=0.9.1 installed=0.9.0\ninstalled ${UNIT}\nreloaded\ninstalled ${HELPER}\nstate current\n`);
const NEWER = ok("release carried=0.9.0 installed=0.9.1\nstate newer\n");
/** A helper from before it knew the operation, as its client answers. */
const OLD = { exitCode: 125, stdout: "", stderr: "nouride-run: no such operation: root\n" };
const refusal = (why: string) => ({ exitCode: 125, stdout: "", stderr: `nouride-run: ${why}\n` });

let dir = "";

/** A helper that answers `check` and `install` from the lists given, in order, and keeps what it was asked. */
function world(answers: { check: ReturnType<typeof ok>[]; install?: ReturnType<typeof ok>[]; level?: number; after?: number }) {
  dir = mkdtempSync(join(tmpdir(), "nr-root-set-"));
  const asked: string[] = [];
  const logged: { level: "info" | "error"; message: string; data: Record<string, unknown> }[] = [];
  const checks = [...answers.check];
  const installs = [...(answers.install ?? [])];
  let levelReads = 0;
  rootSetAskedBy(
    rootSetThrough({
      users: USERS,
      installDir: dir,
      level: answers.level ?? PROTOCOL_LEVEL,
      again: async () => {
        levelReads++;
        return answers.after ?? PROTOCOL_LEVEL;
      },
      log: { info: (message, data) => logged.push({ level: "info", message, data }), error: (message, data) => logged.push({ level: "error", message, data }) },
      ask: async (users, mode) => {
        expect(users).toBe(USERS);
        asked.push(mode);
        const answer = (mode === "check" ? checks : installs).shift();
        if (!answer) throw new Error(`the helper was asked to ${mode} once more than this test answers`);
        return answer;
      },
    }),
  );
  return { asked, logged, levelReads: () => levelReads, pending: () => writeFileSync(join(dir, PENDING_FILE), "{}\n") };
}

afterEach(() => {
  rootSetAskedBy(null);
  noteHelperBehind(null);
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("what root installed, asked of the helper", () => {
  test("current: nothing is installed and nothing is said", async () => {
    const helper = world({ check: [CURRENT] });
    expect(await bringRootSet()).toEqual({ how: "current", brought: [] });
    expect(helper.asked).toEqual(["check"]);
    expect(rootSetSaid()).toBeNull();
    expect(helper.logged).toEqual([]);
  });

  test("behind with no update waiting: the helper installs, and the level it serves is read again", async () => {
    const helper = world({ check: [BEHIND], install: [INSTALLED], level: PROTOCOL_LEVEL - 1 });
    expect(await bringRootSet()).toEqual({ how: "current", brought: [UNIT, HELPER] });
    expect(helper.asked).toEqual(["check", "install"]);
    expect(helper.levelReads()).toBe(1);
    // A read through the helper is no longer refused as one through a helper behind.
    expect(helperBehindSaid()).toBeNull();
    expect(rootSetSaid()).toBeNull();
    expect(helper.logged).toEqual([{ level: "info", message: "what root installed was brought to this release by the root helper", data: { release: "0.9.1", installed: [UNIT, HELPER] } }]);
  });

  test("behind while an update is still to confirm itself: nothing is installed until it has, and it is said meanwhile", async () => {
    const helper = world({ check: [BEHIND, BEHIND], install: [INSTALLED] });
    helper.pending();
    expect(await bringRootSet()).toEqual({ how: "waiting", behind: [UNIT, HELPER] });
    // A release the guard puts back has installed nothing as root.
    expect(helper.asked).toEqual(["check"]);
    expect(helper.logged).toEqual([{ level: "info", message: expect.stringContaining("the root helper brings it up once the update has confirmed itself"), data: { release: "0.9.1", behind: [UNIT, HELPER] } }]);
    expect(rootSetSaid()).toEqual({ message: expect.stringContaining("the root helper brings it up once the update has confirmed itself") });
    expect(rootSetSaid()!.message).toContain("nouride-run@.service, nouride-run");
    // The confirmation removes the marker, then asks again.
    rmSync(join(dir, PENDING_FILE));
    expect((await bringRootSet()).how).toBe("current");
    expect(helper.asked).toEqual(["check", "check", "install"]);
    expect(rootSetSaid()).toBeNull();
  });

  test("installed by a later release than this one carries, the daemon a rollback put back: left alone, nothing said", async () => {
    const helper = world({ check: [NEWER], level: PROTOCOL_LEVEL + 1 });
    expect(await bringRootSet()).toEqual({ how: "current", brought: [] });
    expect(helper.asked).toEqual(["check"]);
    expect(rootSetSaid()).toBeNull();
    expect(helperBehindSaid()).toBeNull();
  });

  test("a helper from before it could do this: said with the one way out, the installer once, and never asked to install", async () => {
    const helper = world({ check: [OLD], level: 1 });
    expect(await bringRootSet()).toEqual({ how: "manual" });
    expect(helper.asked).toEqual(["check"]);
    expect(rootSetSaid()).toEqual({ message: "Finish this update: run the installer once, as root.", hint: expect.stringMatching(/^(In the folder .*: )?`[^`]*install\.sh[^`]*sudo sh[^`]*`\. It keeps your settings and \.nouride\/\. Later updates do not need it\. https:\/\/nouride\.com\/.*#run-the-installer-once-as-root$/) });
    expect(helperBehindSaid()).toContain("it serves protocol level 1");
    expect(rootSetAfterUpdate()).toContain("What root installed stays the earlier release's");
    expect(rootSetAfterUpdate()).toContain(HELPER_BEHIND_HINT);
  });

  test("a helper that does not know the operation is that helper, whatever level it said", async () => {
    world({ check: [OLD] });
    expect(await bringRootSet()).toEqual({ how: "manual" });
  });

  test("a set the helper refuses (unsigned, changed, another key's): said with the helper's reason, nothing installed", async () => {
    const why = "run/nouride-run is not the file the release signed";
    const helper = world({ check: [ok(`state refused\nwhy ${why}\n`)] });
    expect(await bringRootSet()).toEqual({ how: "refused", behind: [], why });
    expect(helper.asked).toEqual(["check"]);
    // Nothing was compared, so nothing is called behind: what is wrong is the set in the install.
    expect(rootSetSaid()).toEqual({ message: `The root helper refuses the files this install carries for what root installed: ${why}.`, hint: HELPER_BEHIND_HINT });
    expect(helper.logged).toEqual([{ level: "error", message: "the root helper refuses the files this install carries for what root installed", data: expect.objectContaining({ why }) }]);
  });

  test("refused at the install itself: what is behind is named with why", async () => {
    world({ check: [BEHIND], install: [refusal("the signature on root.manifest is no key's this helper carries")] });
    expect(await bringRootSet()).toEqual({ how: "refused", behind: [UNIT, HELPER], why: "the signature on root.manifest is no key's this helper carries" });
    expect(rootSetSaid()!.message).toContain("(nouride-run@.service, nouride-run), and the root helper would not bring it up: the signature on root.manifest is no key's this helper carries.");
  });

  test("a part the helper before did not install is asked of the one it brought up, once", async () => {
    const first = ok(`release carried=0.9.1 installed=0.9.0\ninstalled ${HELPER}\nreloaded\nunknown root/later.conf\nstate current\n`);
    const second = ok(`release carried=0.9.1 installed=0.9.1\ninstalled /etc/nouride/later.conf\nreloaded\nstate current\n`);
    const helper = world({ check: [BEHIND, BEHIND], install: [first, second] });
    expect(await bringRootSet()).toEqual({ how: "current", brought: [HELPER, "/etc/nouride/later.conf"] });
    expect(helper.asked).toEqual(["check", "install", "check", "install"]);
  });

  test("Nouride's own unit rewritten: said that it applies from its next start", async () => {
    const helper = world({ check: [BEHIND], install: [ok(`release carried=0.9.1 installed=0.9.0\ninstalled ${DAEMON_UNIT}\nreloaded\nstate current\n`)] });
    await bringRootSet();
    expect(helper.logged[0]!.data).toMatchObject({ installed: [DAEMON_UNIT], note: "Nouride's own unit applies from its next start" });
  });

  test("a build of one's own over an older helper: no signed list to bring up, and the helper still serves less, said", async () => {
    const helper = world({ check: [ok("state none\n")], level: PROTOCOL_LEVEL - 1 });
    expect(await bringRootSet()).toEqual({ how: "manual" });
    expect(helper.asked).toEqual(["check"]);
    expect(helperBehindSaid()).not.toBeNull();
  });

  test("a helper that does not answer is a refusal with its reason, never an exception out of boot", async () => {
    dir = mkdtempSync(join(tmpdir(), "nr-root-set-"));
    rootSetAskedBy(rootSetThrough({ users: USERS, installDir: dir, level: PROTOCOL_LEVEL, again: async () => PROTOCOL_LEVEL, log: { info: () => {}, error: () => {} }, ask: async () => Promise.reject(new Error("timed out")) }));
    expect(await bringRootSet()).toEqual({ how: "refused", behind: [], why: "timed out" });
  });

  test("where no helper is asked over a socket (a daemon that is root, a container): nothing asked, nothing said", async () => {
    world({ check: [OLD], level: 1 });
    await bringRootSet();
    rootSetAskedBy(null);
    expect(await bringRootSet()).toEqual({ how: "current", brought: [] });
    expect(rootSetSaid()).toBeNull();
    expect(rootSetAfterUpdate()).toBeNull();
  });

  test("after an update's swap, `nouride update` is told the helper brings root's parts up once it has confirmed itself", async () => {
    world({ check: [CURRENT] });
    await bringRootSet();
    expect(rootSetAfterUpdate()).toBe("What root installed (the root helper, the units) is brought to it by the root helper once the new version has confirmed itself.");
  });
});

describe("/health and what root installed", () => {
  const ctx = () => ({ gateways: new Map(), db: { walSizeBytes: () => 0 }, config: { daemon: { dataDir: "/tmp/nr-health" } }, providerErrors: new Map(), status: "running", startedAt: Date.now(), agentCount: 1 }) as unknown as DaemonContext;

  test("behind is an issue the dashboard's Home lists, with its way out; current is none", async () => {
    world({ check: [OLD], level: 1 });
    await bringRootSet();
    const health = buildHealth(ctx());
    expect(health.payload.issues).toEqual([expect.stringMatching(/^Finish this update: run the installer once, as root\. .*`.*install\.sh.*`/)]);
    // Said, not failed: every message is still answered, and an update's confirmation reads this status.
    expect(health.payload.status).toBe("ok");
    rootSetAskedBy(null);
    expect(buildHealth(ctx()).payload).not.toHaveProperty("issues");
  });
});

describe("nouride doctor and what root installed", () => {
  const finding = (level: number): AgentUsersFinding => ({ users: USERS, level, reason: "" });
  const answering = (answer: ReturnType<typeof ok>) => async () => answer;
  const here = () => (dir = mkdtempSync(join(tmpdir(), "nr-root-set-")));
  const checksOf = async (...args: Parameters<typeof rootSetChecks>) => (await rootSetChecks(...args)).checks;

  test("asks the helper to check and never to install", async () => {
    const asked: string[] = [];
    await checksOf(finding(PROTOCOL_LEVEL), here(), async (_users, mode) => {
      asked.push(mode);
      return BEHIND;
    });
    expect(asked).toEqual(["check"]);
  });

  test("current is said as fine, with the release; a later release's is fine too", async () => {
    expect(await checksOf(finding(PROTOCOL_LEVEL), here(), answering(CURRENT))).toEqual([{ level: "ok", message: "what root installed (the root helper, the units) is release 0.9.1's" }]);
    expect(await checksOf(finding(PROTOCOL_LEVEL + 1), dir, answering(NEWER))).toEqual([{ level: "ok", message: "what root installed is from a later release (0.9.1) than this Nouride's (0.9.0), and serves it" }]);
  });

  test("behind is bad, with what brings it up; while an update is to confirm itself, a warning that it will be", async () => {
    const [bad] = await checksOf(finding(PROTOCOL_LEVEL), here(), answering(BEHIND));
    expect(bad).toEqual({ level: "bad", message: "What root installed for Nouride is behind this release (nouride-run@.service, nouride-run).", hint: expect.stringContaining("`nouride restart`") });
    expect(bad!.hint).toContain(RERUN_INSTALLER);
    writeFileSync(join(dir, PENDING_FILE), "{}\n");
    const [waiting] = await checksOf(finding(PROTOCOL_LEVEL), dir, answering(BEHIND));
    expect(waiting).toMatchObject({ level: "warn", message: expect.stringContaining("once the update has confirmed itself") });
  });

  test("a helper from before it could do this, and a refused set: bad, each with the installer as its way out", async () => {
    const [old] = await checksOf(finding(1), here(), answering(OLD));
    expect(old).toMatchObject({ level: "bad", message: "Finish this update: run the installer once, as root.", hint: expect.stringContaining("Later updates do not need it.") });
    const [refused] = await checksOf(finding(PROTOCOL_LEVEL), dir, answering(ok("state refused\nwhy root.manifest is not signed\n")));
    expect(refused).toMatchObject({ level: "bad", message: "The root helper refuses the files this install carries for what root installed: root.manifest is not signed.", hint: HELPER_BEHIND_HINT });
  });

  test("a build of one's own whose helper serves less than it asks: said with both levels", async () => {
    const [check] = await checksOf(finding(PROTOCOL_LEVEL - 1), here(), answering(ok("state none\n")));
    expect(check).toMatchObject({ level: "bad", message: expect.stringContaining(`it serves protocol level ${PROTOCOL_LEVEL - 1}, and this Nouride asks for ${PROTOCOL_LEVEL}`) });
    expect(await checksOf(finding(PROTOCOL_LEVEL), dir, answering(ok("state none\n")))).toEqual([]);
  });

  test("says whether the helper compared root's parts itself: then nothing else in doctor has to", async () => {
    const judged = async (answer: ReturnType<typeof ok>, level = PROTOCOL_LEVEL) => (await rootSetChecks(finding(level), dir || here(), answering(answer))).judged;
    expect([await judged(CURRENT), await judged(BEHIND), await judged(NEWER)]).toEqual([true, true, true]);
    // A helper from before it could, a build with no signed list, a refused set: the unit is compared as it always was.
    expect([await judged(OLD, 1), await judged(ok("state none\n")), await judged(ok("state refused\nwhy x\n"))]).toEqual([false, false, false]);
    expect((await rootSetChecks({ users: null, reason: "in a container" }, dir, answering(CURRENT))).judged).toBe(false);
  });

  test("nothing where no helper is asked over a socket", async () => {
    const never = async () => {
      throw new Error("asked");
    };
    expect(await checksOf({ users: null, reason: "in a container" }, here(), never)).toEqual([]);
    expect(await checksOf({ users: { through: "local", binary: "/x", folders: USERS.folders }, reason: "" }, dir, never)).toEqual([]);
  });
});
