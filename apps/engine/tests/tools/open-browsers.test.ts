/**
 * Which browser has a profile open (`setup/open-browsers.ts`): what a copy of a sign-in waits for. By the name the
 * browser was started with, however it is written, and only one that the profile's own user runs.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { AgentPlace } from "@nouride/runtime";
import { OpenBrowsers } from "@/modules/setup/open-browsers.ts";
import { tempDir } from "../helpers.ts";

const PROFILE = "browser/profiles/x-nouride";
/** Nobody on this machine: neither who runs the tests nor root. */
const ANOTHER = 4_000_000;
let root: string;
let place: AgentPlace;

beforeEach(() => {
  root = tempDir("open-browsers");
  place = { agent: "nouva", under: join(root, "private", "nouva"), path: PROFILE };
  mkdirSync(join(place.under, PROFILE), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const openOn = async (value: string, uid?: number) => await new OpenBrowsers(() => [{ pid: 4242, value, ...(uid === undefined ? {} : { uid }) }]).openOn([place]);

test("named by its whole path or from the folder it was started in, however that is written", async () => {
  const whole = `${place.under}/${PROFILE}`;
  for (const value of [whole, `${whole}/`, `${place.under}//browser/./profiles/x-nouride`, `${place.under}/notes/../${PROFILE}`, PROFILE, "x-nouride", "./x-nouride/", "profiles/x-nouride/", "../nouva/browser/profiles/x-nouride"]) {
    expect({ value, open: await openOn(value) }).toEqual({ value, open: "nouva" });
  }
  for (const value of ["", ".", "/", "nouride", "x-nouride-2", `${whole}-2`, `${whole}/Default`, join(root, "private/nestor", PROFILE)]) expect({ value, open: await openOn(value) }).toEqual({ value, open: null });
});

test("a process of another user names what it likes, and holds nobody's copy up", async () => {
  const named = `${place.under}/${PROFILE}`;
  expect(await openOn(named, ANOTHER)).toBeNull();
  // Its owner's, root's (a container started with no user), and one the system does not say who runs.
  expect([await openOn(named, process.getuid!()), await openOn(named, 0), await openOn(named)]).toEqual(["nouva", "nouva", "nouva"]);
});

test("in the browser skill's image every profile is /profile: whose it is, the lock in it says, for its own user's container", async () => {
  expect(await openOn("/profile")).toBeNull();
  symlinkSync("0a1b2c-7", join(place.under, PROFILE, "SingletonLock"));
  expect([await openOn("/profile"), await openOn("/profile/"), await openOn("/profile", ANOTHER)]).toEqual(["nouva", "nouva", null]);
});
