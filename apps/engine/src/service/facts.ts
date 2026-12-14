/**
 * The values this machine's units are written with, as a file root keeps (`FACTS_FILE` in `@nouride/isolation`).
 *
 * `nouride service install` writes it beside the units, and install.sh puts it where only root writes. After an
 * update the root helper writes the release's units from this file and the release's signed templates: the values
 * are root's, so nothing the daemon says, as the service account, reaches a unit root runs.
 */

import { factsText, helperFacts, helperUnits, type Facts, type HelperFolders } from "@nouride/isolation";
import { unitFacts, type UnitParams } from "@/service/unit.ts";

/** The file's name beside the units, before install.sh puts it in place. */
export const FACTS_NAME = "nouride.install.conf";

/** What the helper's units are written with: the daemon's user, its group, and the folders the helper serves. */
export interface HelperInput {
  user: string;
  group: string;
  folders: HelperFolders;
}

/**
 * Every value the daemon's unit and the helper's two are written with. Not the systemd they were written on: the
 * helper reads the one it finds when it writes a unit, which may be a later one than the installer met.
 */
export function installFacts(params: UnitParams, helper: HelperInput): Facts {
  const { systemdVersion: _measured, ...written } = params;
  return new Map([...unitFacts(written), ...helperFacts(helper)]);
}

/** The helper's two units and the values file, by file name: what `nouride service install` writes beside the daemon's unit. */
export function helperFiles(params: UnitParams, helper: HelperInput): Record<string, string> {
  return { ...helperUnits(helper), [FACTS_NAME]: factsText(installFacts(params, helper)) };
}
