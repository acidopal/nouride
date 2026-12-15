/**
 * What `doctor` says of what root wrote where no root helper compares it for it: the daemon's unit against the one
 * this version writes, and the `nouride` launcher against this version's.
 *
 * Where a helper that brings root's parts up answered (`rootSetChecks`), its word is the one on both: it wrote them
 * from this release's templates, or does at the next start, and it knows what a later release left there after a
 * rollback. Without one (a helper from before it could, no helper, a daemon that is root) each is compared here, and
 * the installer is the way out.
 *
 * And, helper or not, the sizes a unit was written with on a machine that has changed since: the installer measures
 * a machine, and nothing else does.
 *
 * On OpenWrt what starts the daemon is procd's init script, which no helper compares: against this version's here.
 */

import { factsOf, LAUNCHER_TEMPLATE, renderTemplate } from "@nouride/isolation";
import type { Check } from "@/cli/commands/doctor-checks.ts";
import { RERUN_INSTALLER } from "@/service/helper-drift.ts";
import { compareInstalledUnit, staleSizes } from "@/service/drift.ts";
import { PROCD_READS, PROCD_SCRIPT, procdScriptDue } from "@/service/procd.ts";

/** OpenWrt's init script, where it is ours and not the one this version writes for the same command and directory. */
export function procdScriptChecks(installed: string | null): Check[] {
  if (!procdScriptDue(installed)) return [];
  return [{ level: "warn", message: `service script: ${PROCD_SCRIPT} was written by an older version`, hint: `It is rewritten after the next confirmed update, where the daemon is root; ${PROCD_READS}.` }];
}

/** Whether an installed launcher is ours and not the one this version writes for the same account and directory. Pure. */
export function launcherBehind(installed: string): boolean {
  if (!installed.startsWith("#!/bin/sh\n# Written by install.sh.")) return false;
  const dir = /^bin='(.*)\/nouride'$/m.exec(installed)?.[1];
  const user = /--reuid='([^']*)'/.exec(installed)?.[1];
  const home = /\bHOME='([^']*)'/.exec(installed)?.[1];
  // Ours, and not written the way this version's reads: an older one.
  if (!dir || !user || !home) return true;
  return renderTemplate(LAUNCHER_TEMPLATE, factsOf({ user, dir, agent_home: home })) !== installed;
}

export function rootWrittenChecks(input: {
  /** The installed unit and launcher, as they read; null where there is none. */
  unit: string | null;
  launcher: string | null;
  /** Whether a root helper compared what root installed itself. */
  judged: boolean;
  now: Parameters<typeof compareInstalledUnit>[1];
  measured: Parameters<typeof staleSizes>[1];
}): Check[] {
  const checks: Check[] = [];
  const drift = input.judged ? null : compareInstalledUnit(input.unit, input.now);
  if (drift && drift.added.length + drift.removed.length > 0) {
    const named = [...drift.added, ...drift.removed].map((line) => line.split("=")[0]).filter((key, i, all) => all.indexOf(key) === i);
    checks.push({
      level: "warn",
      message: `service unit: written by an older version (${named.slice(0, 4).join(", ")}${named.length > 4 ? ` and ${named.length - 4} more` : ""} differ from this one's)`,
      hint: drift.privileged
        ? `It is rewritten after the next confirmed update. To do it now: ${RERUN_INSTALLER} \`nouride service diff\` shows each line.`
        : `${RERUN_INSTALLER} It rewrites the unit and leaves .nouride/ alone. \`nouride service diff\` shows each line.`,
    });
  }
  if (!input.judged && input.launcher !== null && launcherBehind(input.launcher)) {
    checks.push({ level: "warn", message: "CLI: /usr/local/bin/nouride was written by an older version", hint: `${RERUN_INSTALLER} It rewrites the launcher and leaves .nouride/ alone.` });
  }
  for (const note of input.unit === null ? [] : staleSizes(input.unit, input.measured)) {
    checks.push({ level: "warn", message: `service unit: ${note}`, hint: `${RERUN_INSTALLER} It measures this machine again, writes the unit for it, and leaves .nouride/ alone.` });
  }
  return checks;
}
