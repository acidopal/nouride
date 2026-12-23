/**
 * A root helper an update left behind (`service/helper-drift.ts`): the protocol level it serves against the one this
 * Nouride asks for.
 *
 * `nouride update` swaps the install's own copy of the helper and never root's, nor its units. A box so updated ran a
 * newer daemon against a helper with no `get`: every artifact was "not there", and nothing said why. Its bytes were
 * compared first, and two builds of one source differ: a helper "behind" after every release.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { findAgentUsers, PROTOCOL_LEVEL } from "@nouride/isolation";
import { HELPER_BEHIND_HINT, helperBehind, helperBehindSaid, helperBehindSentence, installerSteps, noteHelperBehind, rerunInstaller, ROOT_SET_DOCS } from "@/service/helper-drift.ts";

const FOLDERS = { workspace: "/srv/nouride/.nouride/workspace", reads: ["/srv/nouride/.nouride/agents", "/srv/nouride/.nouride/jobs"], credentials: "/srv/nouride/.nouride/agents/shared/.credentials" };
const INFO = `version=0.1.0\nprotocol=1\nworkspace=${FOLDERS.workspace}\nreads=${FOLDERS.reads.join(":")}\ncredentials=${FOLDERS.credentials}\nlandlock=abi 4\n`;

/** What boot finds of a helper that answers `info` so. */
const found = (info: string) =>
  findAgentUsers({ platform: "linux", inContainer: false, root: false, folders: FOLDERS, binaryPresent: true, socketPresent: true, info: async () => ({ exitCode: 0, stdout: info, stderr: "" }) });

afterEach(() => noteHelperBehind(null));

describe("whether the root helper is behind this Nouride", () => {
  test("not where it serves the level this Nouride asks for, nor a higher one: the daemon a rollback puts back", async () => {
    expect(helperBehind((await found(`${INFO}level=${PROTOCOL_LEVEL}\n`)).level)).toBeNull();
    expect(helperBehind((await found(`${INFO}level=${PROTOCOL_LEVEL + 3}\n`)).level)).toBeNull();
  });

  test("behind where it serves a lower level, and where it says none: a helper from before it said one", async () => {
    const before = await found(INFO);
    // Its commands still run as each agent's own user: the wire is the one it always spoke.
    expect(before.users?.through).toBe("socket");
    expect(helperBehind(before.level)).toEqual({ serves: 1, asks: PROTOCOL_LEVEL });
    expect(helperBehind((await found(`${INFO}level=${PROTOCOL_LEVEL - 1}\n`)).level)).toEqual({ serves: PROTOCOL_LEVEL - 1, asks: PROTOCOL_LEVEL });
    // Anything but a level is none said.
    expect(helperBehind((await found(`${INFO}level=newest\n`)).level)).toEqual({ serves: 1, asks: PROTOCOL_LEVEL });
  });

  test("a helper rebuilt from the same source is not behind: its bytes are never what is compared", async () => {
    const one = await found(`version=0.1.0\nprotocol=1\nworkspace=${FOLDERS.workspace}\nreads=${FOLDERS.reads.join(":")}\ncredentials=${FOLDERS.credentials}\nlandlock=abi 6\nlevel=${PROTOCOL_LEVEL}\n`);
    expect(helperBehind(one.level)).toBeNull();
  });

  test("what boot found is said with both levels and the way out, and nothing once it is current", () => {
    const behind = { serves: 1, asks: 2 };
    expect(helperBehindSentence(behind)).toContain("it serves protocol level 1, and this Nouride asks for 2");
    // What a level added is named, the newest with the rest: a helper one level behind refuses a folder's upload alone.
    expect(helperBehindSentence(behind)).toContain("an agent's files opened or saved from the dashboard, or a folder uploaded into the workspace");
    noteHelperBehind(behind);
    expect(helperBehindSaid()).toContain(helperBehindSentence(behind));
    expect(helperBehindSaid()).toContain(HELPER_BEHIND_HINT);
    noteHelperBehind(null);
    expect(helperBehindSaid()).toBeNull();
  });

  test("the way out is the command for this edition, then the docs: a Pro server is never told the public one-liner", () => {
    expect(installerSteps("basic", "x64")).toBe(`\`curl -fsSL https://get.nouride.com/install.sh | sudo sh\`. It keeps your settings and .nouride/. ${ROOT_SET_DOCS}`);
    expect(installerSteps("router", "x64")).toContain("`curl -fsSL https://get.nouride.com/install.sh | sudo sh -s -- --variant router`");
    const pro = installerSteps("pro", "arm64");
    expect(pro).toContain("`sudo sh install.sh --tarball nouride-pro-linux-arm64.tar.gz --variant pro`");
    expect(pro).not.toContain("curl");
    expect(pro.endsWith(ROOT_SET_DOCS)).toBe(true);
  });

  test("a Pro that came with its license has no tarball: it is told of the command its owner's Library gives, wherever the installer is the fix", () => {
    const library = "open your Library at Nouverse, press Move to another machine on this license, and run the command it shows on this machine";
    expect(installerSteps("pro", "x64")).toContain(library);
    expect(rerunInstaller("pro", "x64")).toContain("`sudo sh install.sh --tarball nouride-pro-linux-x64.tar.gz --variant pro`");
    expect(rerunInstaller("pro", "x64")).toContain(library);
    // The free edition has a public command, and no Library.
    expect(installerSteps("basic", "x64")).not.toContain("Library");
    expect(rerunInstaller("basic", "x64")).toBe("Run the installer again as root: `curl -fsSL https://get.nouride.com/install.sh | sudo sh`.");
  });
});
