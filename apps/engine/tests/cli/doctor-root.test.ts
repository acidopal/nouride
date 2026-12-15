/**
 * What `doctor` says of what root wrote where no root helper compares it (`cli/commands/doctor-root.ts`): the
 * daemon's unit and the `nouride` launcher against this version's, and a unit sized for a machine that has changed.
 *
 * An update never rewrote either, and only the unit was compared: a launcher from an older release stayed, and nothing
 * said so. Where a helper brings root's parts up itself its word is the one, and saying "re-run install.sh" beside it
 * would send a person to do by hand what the next start does, or what a rollback left there on purpose.
 */

import { describe, expect, test } from "bun:test";
import { factsOf, LAUNCHER_TEMPLATE, renderTemplate } from "@nouride/isolation";
import { launcherBehind, rootWrittenChecks } from "@/cli/commands/doctor-root.ts";
import { healthIssues } from "@/cli/commands/doctor-checks.ts";
import { systemdUnit } from "@/service/unit.ts";

const GIB = 1024 ** 3;
const PARAMS = { execStart: "/srv/nouride/nouride start", workingDir: "/srv/nouride", user: "nouride", memoryHighBytes: 4 * GIB, tmpSizeBytes: GIB / 2 };
const UNIT = systemdUnit(PARAMS);
const LAUNCHER = renderTemplate(LAUNCHER_TEMPLATE, factsOf({ user: "nouride", dir: "/srv/nouride", agent_home: "/srv/nouride/.nouride/home" }));
const SAME = { memoryHighBytes: 4 * GIB, tmpSizeBytes: GIB / 2 };
const checks = (over: Partial<Parameters<typeof rootWrittenChecks>[0]> = {}) => rootWrittenChecks({ unit: UNIT, launcher: LAUNCHER, judged: false, now: { helper: false }, measured: SAME, ...over });

describe("what `/health` says of root's parts, in doctor", () => {
  test("is not said a second time: doctor's own check said it, with its way out", () => {
    const sentence = "What root installed for Nouride is behind this release (nouride-run).";
    const issues = [`${sentence} Re-run install.sh as root.`, "sqlite wal 90MB exceeds threshold"];
    expect(healthIssues(issues, [], [sentence]).map((check) => check.message)).toEqual(["health: sqlite wal 90MB exceeds threshold"]);
    // With no check of doctor's own for it (a daemon up, its helper not answering doctor), the daemon's word is kept.
    expect(healthIssues(issues).map((check) => check.message)).toHaveLength(2);
  });
});

describe("what root wrote, where no helper compares it", () => {
  test("this version's unit and launcher on the machine they were written for: nothing to say", () => {
    expect(checks()).toEqual([]);
    expect(checks({ unit: null, launcher: null })).toEqual([]);
  });

  test("a unit from an older version is said, with the installer as the way out", () => {
    const [check, ...rest] = checks({ unit: UNIT.replace(/^UMask=0027$/m, "UMask=0022") });
    expect(check).toEqual({ level: "warn", message: "service unit: written by an older version (UMask differ from this one's)", hint: expect.stringContaining("Run the installer again as root: `") });
    expect(rest).toEqual([]);
  });

  test("a launcher from an older version is said too: nothing compared it before", () => {
    const older = LAUNCHER.replace("exec runuser -u 'nouride' --", "exec runuser -u 'nouride' -m --");
    expect(launcherBehind(older)).toBe(true);
    expect(checks({ launcher: older })).toEqual([{ level: "warn", message: "CLI: /usr/local/bin/nouride was written by an older version", hint: expect.stringContaining("Run the installer again as root: `") }]);
    // Ours, and written before it read this way at all.
    expect(launcherBehind("#!/bin/sh\n# Written by install.sh. Run by root.\nexec /srv/nouride/nouride \"$@\"\n")).toBe(true);
  });

  test("this version's launcher for another account and directory is current; a file that is not ours is not judged", () => {
    expect(launcherBehind(renderTemplate(LAUNCHER_TEMPLATE, factsOf({ user: "svc", dir: "/opt/n r", agent_home: "/opt/n r/.nouride/home" })))).toBe(false);
    expect(launcherBehind("\x7fELF…")).toBe(false);
    expect(launcherBehind("#!/bin/sh\nexec /somewhere/else \"$@\"\n")).toBe(false);
  });

  test("where the helper compared root's parts itself, neither is said here: its word is the one", () => {
    const stale = { unit: UNIT.replace(/^UMask=0027$/m, "UMask=0022"), launcher: LAUNCHER.replace("runuser -u", "runuser -m -u") };
    expect(checks(stale)).toHaveLength(2);
    expect(checks({ ...stale, judged: true })).toEqual([]);
  });

  test("a unit sized for a machine that has changed since is said, helper or not: only the installer measures one", () => {
    const [check] = checks({ judged: true, measured: { memoryHighBytes: 12 * GIB, tmpSizeBytes: GIB / 2 } });
    expect(check).toEqual({ level: "warn", message: expect.stringMatching(/^service unit: MemoryHigh is 4\.0 GiB, sized for a machine with 5\.0 GiB; this one would get 12\.0 GiB$/), hint: expect.stringContaining("It measures this machine again") });
  });
});
