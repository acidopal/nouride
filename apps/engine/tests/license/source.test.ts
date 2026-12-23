/**
 * Where a licensed Community gets its Pro build (`modules/license/source.ts`), and an answer used for a while
 * (`kept-answer.ts`): Nouverse counts what a license asks, and what it answers opens for a quarter of an hour.
 */

import { describe, expect, test } from "bun:test";
import type { Brought } from "@/modules/license/client.ts";
import { keptAnswer } from "@/modules/license/kept-answer.ts";
import { createLicenseSource } from "@/modules/license/source.ts";
import { ID, SECRET } from "./nouverse.ts";

const MINUTE = 60_000;
const IDENTITY = { deviceId: ID, deviceSecret: SECRET, endpoint: "https://service.nouverse.tech", appUrl: "https://app.nouverse.tech" };

describe("an answer used for a while", () => {
  function kept(answers: (() => Promise<string>)[]) {
    let now = 0;
    let asked = 0;
    const get = keptAnswer(
      () => answers[asked++]!(),
      (answer) => (answer === null ? 5 : 100),
      () => now,
    );
    return { get, asked: () => asked, at: (time: number) => (now = time) };
  }

  test("is asked for once by everyone who asks meanwhile, and again once its time is up", async () => {
    const { get, asked, at } = kept([async () => "first", async () => "second"]);
    expect(await Promise.all([get(), get(true)])).toEqual(["first", "first"]);
    at(99);
    expect(await get()).toBe("first");
    at(100);
    expect(await get()).toBe("second");
    expect(asked()).toBe(2);
  });

  test("pressed for, is asked again at once; and one that did not come is kept too, for less", async () => {
    const { get, asked, at } = kept([async () => "first", async () => Promise.reject(new Error("away")), async () => "third"]);
    await get();
    await expect(get(true)).rejects.toThrow("away");
    at(4);
    await expect(get()).rejects.toThrow("away");
    expect(asked()).toBe(2);
    at(5);
    expect(await get()).toBe("third");
  });

  test("one that takes long is kept from when it came, not from when it was asked for", async () => {
    let come!: (answer: string) => void;
    const { get, asked, at } = kept([() => new Promise((resolve) => (come = resolve)), async () => "second"]);
    const first = get();
    at(500);
    void get();
    come("first");
    expect(await first).toBe("first");
    at(599);
    expect(await get()).toBe("first");
    expect(asked()).toBe(1);
  });
});

function source(answers: (Brought | Error)[]) {
  let now = 0;
  const asked: object[] = [];
  const made = createLicenseSource(
    {
      build: async (license, asking) => {
        asked.push({ ...license, ...asking });
        const answer = answers[Math.min(asked.length, answers.length) - 1]!;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
    IDENTITY,
    async () => ({ version: "0.8.72", target: "linux-x64", track: "latest" }),
    () => now,
  );
  return { ...made, asked, at: (time: number) => (now = time) };
}

const build = (expiresAt: number, url = "https://builds.example/first"): Brought => ({
  state: "build",
  build: { tag: "v0.8.99", notesUrl: "https://nouride.com/notes", artifact: "nouride-pro-linux-x64", checksumFile: "CHECKSUMS-pro", url, checksumUrl: `${url}/sums`, signatureUrl: `${url}/sums.sig`, expiresAt },
});

describe("where a license's build comes from", () => {
  test("is a release as the updater takes one, asked for with the license", async () => {
    const { source: from, asked } = source([build(15 * MINUTE)]);
    expect(await from.releases()).toEqual([{ tag: "v0.8.99", publishedAt: null, notesUrl: "https://nouride.com/notes", assets: ["nouride-pro-linux-x64.tar.gz", "CHECKSUMS-pro"] }]);
    expect(asked).toEqual([{ deviceId: ID, deviceSecret: SECRET, version: "0.8.72", target: "linux-x64", track: "latest" }]);
    expect(from.tarballUrl("v0.8.99", "nouride-pro-linux-x64")).toBe("https://builds.example/first");
    expect(from.checksumUrl("v0.8.99", "CHECKSUMS-pro")).toBe("https://builds.example/first/sums");
    expect(from.signatureUrl!("v0.8.99", "CHECKSUMS-pro")).toBe("https://builds.example/first/sums.sig");
    expect(from.staleness!()).toBeNull();
    expect(from.refusal!()).toBeNull();
  });

  test("names no address for another release or another file", async () => {
    const { source: from } = source([build(15 * MINUTE)]);
    await from.releases();
    expect(from.tarballUrl("v0.8.98", "nouride-pro-linux-x64")).toBe("");
    expect(from.tarballUrl("v0.8.99", "nouride-linux-x64")).toBe("");
    expect(from.checksumUrl("v0.8.99", "CHECKSUMS")).toBe("");
  });

  test("is asked again before its addresses close, and at once where a download needs new ones", async () => {
    const { source: from, asked, at } = source([build(9 * MINUTE), build(24 * MINUTE, "https://builds.example/second")]);
    await from.releases();
    at(7 * MINUTE - 1);
    await from.releases();
    expect(asked).toHaveLength(1);
    // Two minutes are left to them: a transfer that starts now would meet them closed.
    at(7 * MINUTE);
    await from.releases();
    expect(asked).toHaveLength(2);
    expect(from.tarballUrl("v0.8.99", "nouride-pro-linux-x64")).toBe("https://builds.example/second");
    await from.releases({ force: true });
    expect(asked).toHaveLength(3);
  });

  test("no build is no release, and why is said for the sentence that says none came", async () => {
    const cases: [Brought, string][] = [
      [{ state: "suspended" }, "its license is suspended"],
      [{ state: "ended", ended: { reason: "refunded", at: null } }, "its license has ended"],
      [{ state: "unknown" }, "its license is on another machine now"],
      [{ state: "older" }, "the newest Pro is older than this version"],
      [{ state: "update_first" }, "this version has to be updated first"],
      [{ state: "none" }, "no Pro is made for this machine"],
    ];
    for (const [answer, why] of cases) {
      const { source: from } = source([answer]);
      expect(from.refusal!()).toBeNull();
      expect(await from.releases()).toEqual([]);
      expect(from.refusal!()).toBe(why);
      expect(from.tarballUrl("v0.8.99", "nouride-pro-linux-x64")).toBe("");
    }
  });

  test("what was last known stays known while Nouverse cannot be asked", async () => {
    const { brought, last, at } = source([{ state: "suspended" }, new Error("away")]);
    expect(last()).toBeNull();
    at(3);
    await brought();
    at(5);
    await expect(brought(true)).rejects.toThrow("away");
    expect(last()).toEqual({ brought: { state: "suspended" }, at: 3 });
  });
});
