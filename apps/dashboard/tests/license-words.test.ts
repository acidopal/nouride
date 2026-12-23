/**
 * What the License page says of a license, a state at a time (`modules/license/words.ts`), and how often it looks
 * again. The page around the words is `mount-license.test.ts`.
 */

import { describe, expect, test } from "bun:test";
import type { LicenseHeld, LicenseStatus } from "@nouride/wire";
import { lookAgainIn } from "@/modules/license/use-license";
import { buildSaid, connectSaid, CONTACT, failedSaid, hasRoom, heldSaid, madeFor, moveSaid, takeTitle, wantsNew } from "@/modules/license/words";
import { STATES } from "./license-states.ts";

const states = Object.entries(STATES) as [string, LicenseStatus][];
const licenses = states.flatMap(([name, status]) => (status.license ? [[name, status.license, status.edition] as [string, LicenseHeld, LicenseStatus["edition"]]] : []));
const FAILURES = ["download", "check", "install", "start"] as const;
/** Every sentence the page can say from here, so a rule about all of them is asked of all of them. */
const EVERY = [
  ...licenses.flatMap(([, license, edition]) => {
    const { badge, said, write } = heldSaid(license, edition);
    return [badge, said, write ?? "", takeTitle(license)];
  }),
  ...(["older", "update_first", "none"] as const).map((build) => buildSaid(build, ["linux-x64"])!),
  ...FAILURES.map(failedSaid),
  ...Object.values(connectSaid),
  moveSaid("pro"),
  moveSaid("community"),
];

describe("what is said of a license", () => {
  test("one that holds, and one Nouverse has not confirmed yet, are no trouble to anyone", () => {
    expect(heldSaid(STATES.licensed.license!, "pro")).toEqual({ badge: "Licensed", tone: "good", said: "This Nouride runs Pro with this license." });
    expect(heldSaid(STATES.heldOnCommunity.license!, "community")).toEqual({ badge: "Licensed", tone: "good", said: "This license is for Pro, and this Nouride runs Community." });
    expect(heldSaid(STATES.pending.license!, "pro")).toMatchObject({ badge: "Checking", tone: "plain" });
    expect(heldSaid(STATES.box.license!, "pro")).toMatchObject({ badge: "Licensed", tone: "good", said: "This is a Nouride Box, and its license came with it." });
    expect(heldSaid(STATES.hosted.license!, "pro")).toMatchObject({ badge: "Run by Nouverse", tone: "good" });
  });

  test("every state that is not a good one says first that this Nouride keeps running, and what a Pro is without", () => {
    const troubled = licenses.filter(([, license, edition]) => heldSaid(license, edition).tone === "warn");
    expect(troubled.map(([name]) => name)).toEqual(expect.arrayContaining(["suspended", "otherHardware", "moved", "refunded", "revoked", "refundedOnCommunity", "movedOnCommunity"]));
    for (const [name, license, edition] of troubled) {
      const { said } = heldSaid(license, edition);
      expect({ name, keeps: said.includes("This Nouride keeps running"), updates: said.includes("takes no more Pro updates") }).toEqual({ name, keeps: true, updates: edition === "pro" });
    }
  });

  test("why it is over, each in its own words, with the day where Nouverse gave one", () => {
    const over = (reason: NonNullable<LicenseHeld["ended"]>["reason"], at: string | null) => heldSaid({ ...STATES.refunded.license!, ended: { reason, at } }, "pro");
    const day = new Date("2026-12-20T08:00:00.000Z").toLocaleDateString(undefined, { dateStyle: "long" });
    expect(over("refunded", "2026-12-20T08:00:00.000Z")).toMatchObject({ badge: "Refunded", said: expect.stringContaining(`This license was refunded on ${day}.`) });
    expect(over("refunded", null).said).toStartWith("This license was refunded. ");
    for (const reason of ["revoked", "retired"] as const) {
      const ended = over(reason, "2026-12-20T08:00:00.000Z");
      expect(ended).toMatchObject({ badge: "Ended", write: "If that looks wrong, write to" });
      expect(ended.said).toStartWith(`Nouverse ended this license on ${day}.`);
    }
    // Moved is its owner's own doing: no day, and nobody to write to about it.
    expect(over("moved", null)).toMatchObject({ badge: "Moved", said: expect.stringContaining("This license is on another machine now.") });
    expect(over("moved", null).write).toBeUndefined();
    // Over, with no reason given: Nouverse's word all the same.
    expect(heldSaid({ ...STATES.refunded.license!, ended: null }, "pro").badge).toBe("Ended");
    expect(heldSaid(STATES.suspended.license!, "pro")).toMatchObject({ badge: "Suspended", write: "To have that lifted, write to" });
    expect(CONTACT).toBe("contact@nouverse.tech");
  });

  test("nothing speaks of a renewal, or of a day the updates end", () => {
    for (const said of EVERY) expect(said).not.toMatch(/renew|expire|a year|annual|subscription|until/i);
    expect(EVERY.length).toBeGreaterThan(40);
  });
});

describe("what can be done about it", () => {
  test("there is room for one where there is none, or the one there is counts for this machine no more", () => {
    const room = licenses.filter(([, license]) => hasRoom(license)).map(([name]) => name);
    expect(room.sort()).toEqual(["moved", "movedAndContainer", "movedAndOlder", "movedOnCommunity", "otherHardware", "refunded", "refundedAndUnreachable", "refundedOnCommunity", "revoked"]);
    expect(hasRoom(null)).toBe(true);
    // A Box's own, over or not, is not replaced from this page.
    expect(hasRoom({ ...STATES.box.license!, state: "ended", ended: { reason: "retired", at: null } })).toBe(false);
  });

  test("a new one is wanted only where the last is over: one that moved, or is another machine's, is still its owner's", () => {
    expect(wantsNew(null)).toBe(true);
    expect(wantsNew(STATES.refunded.license)).toBe(true);
    expect(wantsNew(STATES.revoked.license)).toBe(true);
    for (const state of ["moved", "otherHardware", "licensed", "suspended", "pending", "box", "hosted"] as const) expect({ state, new: wantsNew(STATES[state].license) }).toEqual({ state, new: false });
    expect([null, STATES.refunded.license, STATES.moved.license, STATES.otherHardware.license].map(takeTitle)).toEqual([
      "Already have a license?",
      "Have another license?",
      "Bring it back, or use another license",
      "Use it here, or use another license",
    ]);
  });

  test("moving it says what becomes of this one: on Pro that no newer Pro comes, on Community nothing of the kind", () => {
    expect(moveSaid("pro")).toBe("You move it in your Nouverse Library. After that, this Nouride keeps running with everything on it, and takes no more Pro updates.");
    expect(moveSaid("community")).toBe("You move it in your Nouverse Library. After that, this Nouride keeps running as it is, with everything on it.");
  });

  test("a change that failed says what it stopped at, and that nothing was lost", () => {
    expect(new Set(FAILURES.map(failedSaid)).size).toBe(4);
    for (const what of FAILURES) expect(failedSaid(what)).toMatch(/is as it was\./);
    expect(failedSaid("start")).toContain("went back to Community by itself");
    expect(failedSaid("check")).toContain("it was thrown away");
  });
});

describe("the machines Pro is made for", () => {
  test("are named as a person would, from what Nouverse says it publishes", () => {
    expect(madeFor(["linux-x64", "linux-arm64", "linux-x64-musl", "linux-arm64-musl", "darwin-arm64"])).toBe("Linux (x64 and ARM64) and Macs with Apple silicon");
    expect(madeFor(["linux-arm64-musl"])).toBe("Linux (ARM64)");
    expect(madeFor(["linux-x64", "linux-x64-musl", "darwin-arm64", "darwin-x64"])).toBe("Linux (x64) and Macs");
    expect(madeFor(["darwin-x64"])).toBe("Intel Macs");
    expect(madeFor([])).toBeNull();
  });

  test("a Pro for Linux with none for Alpine says so, which an Alpine reads as being Linux too", () => {
    expect(madeFor(["linux-x64", "linux-arm64", "darwin-arm64"])).toBe("Linux (x64 and ARM64, not Alpine) and Macs with Apple silicon");
    expect(buildSaid("none", ["linux-x64"])).toBe("There is no Pro for this kind of machine yet. It is made for Linux (x64, not Alpine).");
  });

  test("none for this one says which there are, and with none at all names none", () => {
    expect(buildSaid("none", ["linux-arm64", "linux-arm64-musl"])).toBe("There is no Pro for this kind of machine yet. It is made for Linux (ARM64).");
    expect(buildSaid("none", [])).toBe("There is no Pro for this kind of machine yet.");
    expect(buildSaid("available", ["linux-arm64"])).toBeNull();
    expect(buildSaid(null, [])).toBeNull();
    expect(buildSaid("older", [])).toContain("You can change to Pro here once a newer one is out.");
    expect(buildSaid("update_first", [])).toBe("This Nouride has to be updated before it can change to Pro.");
  });
});

describe("looking again", () => {
  test("by the second while it changes, every few while an account or Nouverse's word is waited for, and never otherwise", () => {
    const every = Object.fromEntries(states.map(([name, status]) => [name, lookAgainIn(status)]));
    const { downloading, installing, restarting, connecting, pending, ...still } = every;
    expect([downloading, installing, restarting]).toEqual([1_000, 1_000, 1_000]);
    expect([connecting, pending]).toEqual([3_000, 3_000]);
    expect(Object.entries(still).filter(([, ms]) => ms !== false)).toEqual([]);
    expect(lookAgainIn(undefined)).toBe(false);
  });
});
