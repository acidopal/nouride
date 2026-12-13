/**
 * A path looked up off the daemon's thread, given up on after a time (`lookedUpWithin`). A lookup given up on still
 * holds one of the runtime's threads until its drive answers: an agent naming several paths under a hung mount used the
 * pool up, and every file operation of the daemon's waited. So at most two are left hanging, and none is started under a
 * mount where one still hangs.
 */

import { describe, expect, test } from "bun:test";
import { lookedUpWithin, MOST_HANGING, placeOf } from "../src/path-later.ts";

const TABLE = [
  "22 1 0:21 / / rw,relatime - ext4 /dev/sda1 rw",
  "35 22 0:32 / /mnt/nas rw,relatime - nfs4 nas:/share rw",
  "36 22 0:33 / /mnt/my\\040disk rw,relatime - exfat /dev/sdb1 rw",
].join("\n");

describe("the mount a path is under", () => {
  test("the longest mount point it is under, read from the table's text, its escapes read", () => {
    expect(placeOf("/mnt/nas/photos/2026", () => TABLE)).toBe("/mnt/nas");
    expect(placeOf("/mnt/nas", () => TABLE)).toBe("/mnt/nas");
    expect(placeOf("/mnt/nasty/x", () => TABLE)).toBe("/");
    expect(placeOf("/mnt/my disk/a", () => TABLE)).toBe("/mnt/my disk");
    expect(placeOf("/home/peb/projects", () => TABLE)).toBe("/");
  });

  test("its first two folders where there is no table to read", () => {
    expect(placeOf("/mnt/usb/photos", () => {
      throw new Error("no /proc");
    })).toBe("/mnt/usb");
  });
});

describe.skipIf(process.platform !== "linux")("lookups left hanging", () => {
  test("none started beside one that hangs, at most two hanging in all, and looked up again once they answer", async () => {
    // `/proc` and `/sys` are mounts of their own on every Linux, and `/` is one too: three places.
    const held: (() => void)[] = [];
    const asked: string[] = [];
    const hangs = (path: string) => (asked.push(path), new Promise<void>((done) => held.push(done)));
    expect(MOST_HANGING).toBe(2);
    expect(await lookedUpWithin("/proc/self/x", 30, hangs)).toBe(false);
    // Under the same mount as one still hanging: not asked.
    asked.length = 0;
    expect(await lookedUpWithin("/proc/1/y", 30, hangs)).toBe(false);
    expect(asked).toEqual([]);
    // Another mount is asked, and hangs too: two in all.
    expect(await lookedUpWithin("/sys/kernel/z", 30, hangs)).toBe(false);
    expect(asked).toEqual(["/sys/kernel/z"]);
    // Past the most: nothing asked anywhere, whatever the mount.
    asked.length = 0;
    expect(await lookedUpWithin("/usr", 30, async () => void asked.push("/usr"))).toBe(false);
    expect(asked).toEqual([]);
    // They answer at last: lookups are asked again.
    for (const done of held) done();
    await Promise.resolve();
    await Promise.resolve();
    expect(await lookedUpWithin("/proc/self/x", 30, async () => void asked.push("again"))).toBe(true);
    expect(asked).toEqual(["again"]);
  });
});

describe("lookups under the same mount", () => {
  const MOUNTS = ["22 1 0:21 / / rw - ext4 /dev/sda1 rw", ...["a", "b", "c", "d"].map((name, n) => `${40 + n} 22 0:${50 + n} / /mnt/${name} rw - nfs4 nas:/${name} rw`)].join("\n");
  const table = () => MOUNTS;

  test("twenty paths under one that hangs start one lookup; one that answered before is still asked when two hang", async () => {
    const held: (() => void)[] = [];
    const asked: string[] = [];
    const hangs = (path: string) => (asked.push(path), new Promise<void>((done) => held.push(done)));
    const quick = async (path: string) => void asked.push(path);
    expect(await lookedUpWithin("/mnt/c/early", 30, quick, table)).toBe(true);
    asked.length = 0;
    const twenty = await Promise.all(Array.from({ length: 20 }, (_, n) => lookedUpWithin(`/mnt/a/file-${n}`, 30, hangs, table)));
    expect(twenty.every((said) => !said)).toBe(true);
    expect(asked).toEqual(["/mnt/a/file-0"]);
    expect(await lookedUpWithin("/mnt/b/x", 30, hangs, table)).toBe(false);
    asked.length = 0;
    // Two places hang: one seen to answer is asked still, one never seen is not; neither under a hung one.
    expect(await lookedUpWithin("/mnt/c/later", 30, quick, table)).toBe(true);
    expect(await lookedUpWithin("/mnt/d/new", 30, quick, table)).toBe(false);
    expect(await lookedUpWithin("/mnt/a/again", 30, quick, table)).toBe(false);
    expect(asked).toEqual(["/mnt/c/later"]);
    for (const done of held) done();
    await Promise.resolve();
    await Promise.resolve();
    expect(await lookedUpWithin("/mnt/d/new", 30, quick, table)).toBe(true);
  });
});
