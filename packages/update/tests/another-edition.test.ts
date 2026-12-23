/**
 * The check, asked for another edition than the one installed: a Community install that has taken a license asks for
 * the Pro build. What changes is which files count and that this same version is an update; what does not is
 * everything that makes one safe: a release is never older, its checksum file covers the build, its floor holds, and
 * a licensed build is planned only with its signature.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { checkForUpdate } from "../src/index.ts";
import { forgetChannel, type Release, type ReleaseSource } from "../src/release.ts";
import type { InstallFacts } from "../src/plan.ts";

beforeEach(() => forgetChannel());

const COMMUNITY: InstallFacts = {
  version: "0.8.72",
  edition: "basic",
  installDir: "/srv/nouride",
  installDirWritable: true,
  supervisor: "systemd",
  restartsOnExit: true,
  compiled: true,
  platform: "linux",
  arch: "x64",
  musl: false,
};

const PRO = ["nouride-pro-linux-x64.tar.gz", "CHECKSUMS-pro"];
const COVERING = "aaaa  ./nouride-pro-linux-x64.tar.gz";

/** The one release a license is offered, as its source gives it: the build and its checksum file, each at an address that opens for a while. */
const licensed = (tag: string, assets = PRO): ReleaseSource => ({
  name: "license",
  releases: async (): Promise<Release[]> => [{ tag, publishedAt: null, notesUrl: `https://nouride.example/${tag}`, assets }],
  tarballUrl: (of, artifact) => `https://builds.example/${of}/${artifact}.tar.gz?X-Amz-Signature=1`,
  checksumUrl: (of, sums) => `https://builds.example/${of}/${sums}?X-Amz-Signature=2`,
  signatureUrl: (of, sums) => `https://builds.example/${of}/${sums}.sig?X-Amz-Signature=3`,
  staleness: () => null,
});

const sums = (text: string) => (async () => ({ ok: true, status: 200, text: async () => text })) as unknown as typeof fetch;
const ask = (source: ReleaseSource, facts: InstallFacts = COMMUNITY, text = COVERING) => checkForUpdate({ facts, edition: "pro", source, fetchImpl: sums(text) });

describe("a check for another edition", () => {
  test("takes the same version of it, planned with that edition's own files and signature", async () => {
    const check = await ask(licensed("v0.8.72"));
    expect(check).toMatchObject({ current: "0.8.72", latest: "v0.8.72", newer: true, notesUrl: "https://nouride.example/v0.8.72" });
    expect(check.plan).toEqual({
      can: true,
      from: "0.8.72",
      to: "v0.8.72",
      artifact: "nouride-pro-linux-x64",
      tarballUrl: "https://builds.example/v0.8.72/nouride-pro-linux-x64.tar.gz?X-Amz-Signature=1",
      checksumUrl: "https://builds.example/v0.8.72/CHECKSUMS-pro?X-Amz-Signature=2",
      checksumFile: "CHECKSUMS-pro",
      signatureUrl: "https://builds.example/v0.8.72/CHECKSUMS-pro.sig?X-Amz-Signature=3",
    });
  });

  test("takes a newer one, and never an older one", async () => {
    expect(await ask(licensed("v0.8.73"))).toMatchObject({ latest: "v0.8.73", newer: true });
    const older = await ask(licensed("v0.8.71"));
    expect(older).toMatchObject({ newer: false });
    expect(older.plan).toBeUndefined();
  });

  test("with nothing offered there is nothing to take, though this version is the one asked about", async () => {
    const none = await ask({ ...licensed("v0.8.72"), releases: async () => [] });
    expect(none).toMatchObject({ latest: "0.8.72", newer: false });
    expect(none.plan).toBeUndefined();
  });

  test("a build its checksum file does not cover is not taken, in the same version as in a newer one", async () => {
    for (const tag of ["v0.8.72", "v0.8.73"]) {
      const check = await ask(licensed(tag), COMMUNITY, "aaaa  ./nouride-pro-linux-arm64.tar.gz");
      expect([tag, check.newer, check.plan]).toEqual([tag, false, undefined]);
    }
  });

  test("the floor holds: a newer build that needs another version first is not taken", async () => {
    const check = await ask(licensed("v0.9.0"), COMMUNITY, `${COVERING}\n# nouride-min-version: 0.8.79`);
    expect(check.newer).toBe(false);
    expect(check.plan).toBeUndefined();
  });

  test("a source that publishes no signature is refused before anything is downloaded", async () => {
    const { signatureUrl: _none, ...unsigned } = licensed("v0.8.72");
    const check = await ask(unsigned);
    expect(check.plan?.can === false && check.plan.reason).toBe("the pro edition installs only signed releases, and this release channel publishes no signature");
  });

  test("what the install cannot do for an update it cannot do for this either: a container, a folder it may not write", async () => {
    const container = await ask(licensed("v0.8.72"), { ...COMMUNITY, supervisor: "docker" });
    expect(container.plan?.can === false && container.plan.reason).toContain("this install is a container");
    const readOnly = await ask(licensed("v0.8.72"), { ...COMMUNITY, installDirWritable: false });
    expect(readOnly.plan?.can === false && readOnly.plan.reason).toContain("cannot write /srv/nouride");
  });

  test("the installed edition named again changes nothing: its own version is no update", async () => {
    const check = await checkForUpdate({ facts: { ...COMMUNITY, edition: "pro" }, edition: "pro", source: licensed("v0.8.72"), fetchImpl: sums(COVERING) });
    expect(check.newer).toBe(false);
  });
});
