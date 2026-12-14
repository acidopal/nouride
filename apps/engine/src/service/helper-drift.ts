/**
 * Whether the root helper serves what this Nouride asks of it, by its protocol level.
 *
 * `nouride update` swaps `run/nouride-run` inside the install and never the root copy the socket runs, nor the
 * helper's units in `/etc/systemd/system`: a daemon that is not root may write neither. A box updated so ran a newer
 * daemon against an older helper, which refused what it did not know yet (`get`, how an artifact's files are read) and
 * said so nowhere a person looks: every artifact was "not there". A newer helper under its older unit was worse, its
 * state folder read-only and every agent's command refused.
 *
 * The helper says a level (`PROTOCOL` in its `request.rs`), held to the one its unit was written for, and this daemon
 * asks for one (`PROTOCOL_LEVEL`). Not the helper's bytes: two builds of one source differ, and a helper found "behind"
 * after every release is one a person stops reading. A helper above this daemon's level serves it too: nothing it
 * serves is ever taken away, so the daemon a rollback puts back finds nothing behind.
 */

import { PROTOCOL_LEVEL } from "@nouride/isolation";

/** What re-running the installer does here, said wherever the helper's being behind shows. */
export const HELPER_BEHIND_HINT = "Re-run install.sh as root: it puts the helper and its units in place together, and leaves .nouride/ alone.";

/** The level the helper serves and the one this Nouride asks for. */
export interface HelperBehind {
  serves: number;
  asks: number;
}

/** What the helper is behind by, from the level its `info` answered (none: a helper from before it said one); null when it serves this Nouride. */
export function helperBehind(serves: number | undefined, asks: number = PROTOCOL_LEVEL): HelperBehind | null {
  const level = serves ?? 1;
  return level < asks ? { serves: level, asks } : null;
}

/** The sentence for a person: what is behind and what it breaks. */
export function helperBehindSentence(behind: HelperBehind): string {
  return `Nouride's root helper is older than this Nouride (it serves protocol level ${behind.serves}, and this Nouride asks for ${behind.asks}), so what it does not serve yet is refused: reading an agent's files, where the helper is from before it did.`;
}

let found: string | null = null;

/** Kept by boot for the routes that read an agent's files through the helper; null when nothing is behind. */
export function noteHelperBehind(behind: HelperBehind | null): void {
  found = behind ? `${helperBehindSentence(behind)} ${HELPER_BEHIND_HINT}` : null;
}

/** Why a read through the helper was refused, where boot found the helper behind; else null. */
export function helperBehindSaid(): string | null {
  return found;
}
