/**
 * Whether the root helper and its two units are the ones this install carries.
 *
 * `nouride update` swaps `run/nouride-run` inside the install and never the root copy the socket runs, nor the
 * helper's units in `/etc/systemd/system`: a daemon that is not root may write neither, and only install.sh puts them
 * in place. A box updated so ran a newer daemon against an older helper, which refused what it did not know yet (`get`,
 * how an artifact's files are read) and said so nowhere a person looks: every artifact was "not there". A newer helper
 * under its older unit was worse, its state folder read-only and every agent's command refused. So the binary and both
 * units are compared, and the way out named is the installer's, which puts all three in place together.
 */

import { fileExistsSync, join, readFileBytes, readTextFileIfExists } from "@nouride/runtime";
import { HELPER_BINARY, helperUnits, type HelperFolders } from "@nouride/isolation";

/** Where install.sh copies the helper's units. */
const UNIT_DIR = "/etc/systemd/system";

/** What re-running the installer does here, said wherever the helper's being behind shows. */
export const HELPER_BEHIND_HINT = "Re-run install.sh as root: it puts the helper and its units in place together, and leaves .nouride/ alone.";

export interface HelperDriftInput {
  /** The install directory, whose `run/nouride-run` an update swapped. */
  installDir: string;
  /** The daemon's service user, whose group alone may reach the socket: the units are compared only where it is known. */
  user: string | null;
  folders: HelperFolders;
  /** Tests' own. */
  binary?: string;
  unitDir?: string;
}

/** What of the helper is not this install's: its binary's path, and each unit by name. Empty when all of it is. */
export async function helperBehind(o: HelperDriftInput): Promise<string[]> {
  const behind: string[] = [];
  const carried = join(o.installDir, "run", "nouride-run");
  const binary = o.binary ?? HELPER_BINARY;
  if (fileExistsSync(carried) && fileExistsSync(binary) && !sameBytes(await readFileBytes(carried), await readFileBytes(binary))) behind.push(binary);
  if (o.user === null) return behind;
  for (const [name, text] of Object.entries(helperUnits({ user: o.user, group: o.user, folders: o.folders }))) {
    const installed = await readTextFileIfExists(join(o.unitDir ?? UNIT_DIR, name)).catch(() => null);
    if (installed !== null && installed !== text) behind.push(name);
  }
  return behind;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** The sentence for a person: what is behind and what it breaks. */
export function helperBehindSentence(behind: readonly string[]): string {
  return `Nouride's root helper is older than this Nouride (${behind.join(", ")}), so agents' files cannot be read here and agents' newer commands are refused.`;
}

let found: string | null = null;

/** Kept by boot for the routes that read an agent's files through the helper; null when nothing is behind. */
export function noteHelperBehind(behind: readonly string[]): void {
  found = behind.length > 0 ? `${helperBehindSentence(behind)} ${HELPER_BEHIND_HINT}` : null;
}

/** Why a read through the helper was refused, where boot found the helper behind; else null. */
export function helperBehindSaid(): string | null {
  return found;
}
