/**
 * What the License page says of the license this Nouride has, a state at a time.
 *
 * Whatever happened to a license, the first thing its owner asks is whether their Nouride still works, so every state
 * that is not a good one says that it does before it says what to do. Nothing here names a day releases end or a
 * renewal: what the page can tell is whose the license is, where it is, and how to have one here.
 */

import type { LicenseBuild, LicenseChange, LicenseConnect, LicenseHeld, LicenseStatus } from "@nouride/wire";

/** Where a person writes about a license that is suspended, or was ended and should not have been. */
export const CONTACT = "contact@nouverse.tech";

export interface Said {
  badge: string;
  tone: "good" | "warn" | "plain";
  said: string;
  /** The address to write to follows the sentence. */
  write?: string;
}

/** "23 December 2026", in the reader's own language and order. */
const day = (at: string): string => new Date(at).toLocaleDateString(undefined, { dateStyle: "long" });

/** What it changes here when a license is not in force: nothing that is on it, and on Pro, that no newer Pro comes. */
const GOES_ON: Readonly<Record<LicenseStatus["edition"], string>> = {
  pro: "Nouride keeps running with everything on it, and takes no more Pro updates.",
  community: "Nouride keeps running as it is, with everything on it.",
};
const keepsRunning = (edition: LicenseStatus["edition"]): string => `This ${GOES_ON[edition]}`;

/** Under the way to another machine: where it is done, and what becomes of this one. */
export const moveSaid = (edition: LicenseStatus["edition"]): string => `You move it in your Nouverse Library. After that, this ${GOES_ON[edition]}`;

function endedSaid({ reason, at }: NonNullable<LicenseHeld["ended"]>, edition: LicenseStatus["edition"]): Said {
  const on = at ? ` on ${day(at)}` : "";
  switch (reason) {
    case "refunded":
      return { badge: "Refunded", tone: "warn", said: `This license was refunded${on}. ${keepsRunning(edition)}` };
    case "moved":
      return { badge: "Moved", tone: "warn", said: `This license is on another machine now. ${keepsRunning(edition)}` };
    case "revoked":
    case "retired":
      return { badge: "Ended", tone: "warn", said: `Nouverse ended this license${on}. ${keepsRunning(edition)}`, write: "If that looks wrong, write to" };
  }
}

/** The license as its card says it. */
export function heldSaid(license: LicenseHeld, edition: LicenseStatus["edition"]): Said {
  if (license.kind === "hosted") return { badge: "Run by Nouverse", tone: "good", said: "Nouverse runs this Nouride for you and keeps it up to date. There is no license to add or to move here." };
  switch (license.state) {
    case "active":
      if (license.kind === "box") return { badge: "Licensed", tone: "good", said: "This is a Nouride Box, and its license came with it." };
      return edition === "pro"
        ? { badge: "Licensed", tone: "good", said: "This Nouride runs Pro with this license." }
        : { badge: "Licensed", tone: "good", said: "This license is for Pro, and this Nouride runs Community." };
    case "pending":
      return { badge: "Checking", tone: "plain", said: "The license is here, and Nouverse has not confirmed it yet. That goes on by itself." };
    case "suspended":
      return { badge: "Suspended", tone: "warn", said: `Nouverse has suspended this license. ${keepsRunning(edition)}`, write: "To have that lifted, write to" };
    case "mismatch":
      return { badge: "Another machine's", tone: "warn", said: `This license was set up on another machine. ${keepsRunning(edition)}` };
    case "ended":
      return endedSaid(license.ended ?? { reason: "retired", at: null }, edition);
  }
}

/**
 * Whether a license can be taken here: there is none, or the one there is no longer counts for this machine. A Box's
 * came with it and a hosted Nouride has none of its own, so neither takes another.
 */
export const hasRoom = (license: LicenseHeld | null): boolean => license === null || (license.kind === "server" && (license.state === "ended" || license.state === "mismatch"));

/**
 * Whether a new one is what is wanted here: there is none, or it is over for good. One that was moved, or was set up on
 * other hardware, is still its owner's: they bring it back rather than pay for another.
 */
export const wantsNew = (license: LicenseHeld | null): boolean => license === null || (license.kind === "server" && license.state === "ended" && license.ended?.reason !== "moved");

/** What the card that takes one is called, under what was said of the one there was. */
export function takeTitle(license: LicenseHeld | null): string {
  if (license === null) return "Already have a license?";
  if (wantsNew(license)) return "Have another license?";
  return license.state === "mismatch" ? "Use it here, or use another license" : "Bring it back, or use another license";
}

/** How connecting an account ended without one. */
export const connectSaid: Readonly<Record<Exclude<LicenseConnect["state"], "waiting">, string>> = {
  denied: "The connection was turned down at Nouverse. Nothing changed here.",
  expired: "The connection was not made in time. Nothing changed here, and you can start again.",
};

/** What the change to Pro stopped at, and that nothing was lost by it. */
export function failedSaid(what: NonNullable<LicenseChange["failed"]>["what"]): string {
  switch (what) {
    case "download":
      return "Pro did not finish downloading. This Nouride is as it was.";
    case "check":
      return "What was downloaded is not a Pro that Nouverse signed, so it was thrown away. This Nouride is as it was.";
    case "install":
      return "Pro could not be put in place. This Nouride is as it was.";
    case "start":
      return "Pro was put in place and did not start, so Nouride went back to Community by itself. Everything on it is as it was.";
  }
}

/** `["linux-x64", "linux-arm64-musl", "darwin-arm64"]` → "Linux (x64 and ARM64) and Macs with Apple silicon". */
export function madeFor(targets: readonly string[]): string | null {
  const has = (start: string) => targets.some((target) => target.startsWith(start));
  const linux = [has("linux-x64") && "x64", has("linux-arm64") && "ARM64"].filter(Boolean).join(" and ");
  const mac = has("darwin-arm64") ? (has("darwin-x64") ? "Macs" : "Macs with Apple silicon") : has("darwin-x64") ? "Intel Macs" : "";
  // Alpine has a C library of its own: a Pro built for the usual one does not run there, on the same processor.
  const alpine = targets.some((target) => target.endsWith("-musl"));
  return [linux && `Linux (${linux}${alpine ? "" : ", not Alpine"})`, mac].filter(Boolean).join(" and ") || null;
}

/** Why this machine cannot become Pro now, where that is about the Pro there is. Null where it can. */
export function buildSaid(build: LicenseBuild | null, targets: readonly string[]): string | null {
  switch (build) {
    case "older":
      return "This Nouride is newer than the newest Pro, and an older version could not open everything on it. You can change to Pro here once a newer one is out.";
    case "update_first":
      return "This Nouride has to be updated before it can change to Pro.";
    case "none": {
      const machines = madeFor(targets);
      return `There is no Pro for this kind of machine yet.${machines ? ` It is made for ${machines}.` : ""}`;
    }
    case "available":
    case null:
      return null;
  }
}
