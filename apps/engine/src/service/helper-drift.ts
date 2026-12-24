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
import { EDITION, type BuildEdition } from "@/commons/build.ts";

/** The docs' section on what root installed: why, and the Pro server's steps in full. */
export const ROOT_SET_DOCS = "https://nouride.com/en/docs/deployment/updating/#run-the-installer-once-as-root";

/**
 * The installer once as root, said wherever the helper or its units are behind: the command to run first, then where
 * the reason is. "Re-run install.sh" alone left a person guessing which command, and a Pro server that ran the public
 * one-liner would have been put back to the free edition.
 */
export function installerSteps(edition: BuildEdition, arch: string, then = ""): string {
  const where = edition === "pro" ? "In the folder with this version's Pro tarball and its CHECKSUMS-pro files: " : "";
  return `${where}\`${installerCommand(edition, arch)}\`.${withNoTarball(edition)} It keeps your settings and .nouride/.${then ? ` ${then}` : ""} ${ROOT_SET_DOCS}`;
}

/** A Pro that came with its license never had a tarball: Nouverse gives its owner a command that installs the same, as root. */
function withNoTarball(edition: BuildEdition): string {
  return edition === "pro" ? " With no such tarball: open your Library at Nouverse, press Move to another machine on this license, and run the command it shows on this machine." : "";
}

/** The installer as this edition runs it: the public one-liner, or the Pro tarball beside it, which is no public download. */
function installerCommand(edition: BuildEdition, arch: string): string {
  if (edition === "pro") return `sudo sh install.sh --tarball nouride-pro-linux-${arch}.tar.gz --variant pro`;
  return `curl -fsSL https://get.nouride.com/install.sh | sudo sh${edition === "router" ? " -s -- --variant router" : ""}`;
}

/** "Run the installer again" with the command itself, for each place whose fix is the installer run once more. */
export function rerunInstaller(edition: BuildEdition, arch: string): string {
  return `Run the installer again as root: \`${installerCommand(edition, arch)}\`.${withNoTarball(edition)}`;
}

/** The same, for this build. */
export const RERUN_INSTALLER = rerunInstaller(EDITION, process.arch);

/** This build's own way out, for each place that says the helper is behind. */
export const HELPER_BEHIND_HINT = `Run the installer once as root. ${installerSteps(EDITION, process.arch)}`;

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
  return `Nouride's root helper is older than this Nouride (it serves protocol level ${behind.serves}, and this Nouride asks for ${behind.asks}), so what it does not serve yet is refused. Whichever it is from before: an agent's files opened or saved from the dashboard, or a folder uploaded into the workspace.`;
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
