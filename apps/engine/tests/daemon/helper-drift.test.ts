/**
 * A root helper an update left behind (`service/helper-drift.ts`): the binary and its two units against the ones this
 * install carries.
 *
 * `nouride update` swaps the install's own copy of the helper and never root's, nor its units. A box so updated ran a
 * newer daemon against a helper with no `get`: every artifact was "not there", and nothing said why. Its newer helper
 * under the older unit refused every agent's command (a state folder the unit kept read-only).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { helperUnits } from "@nouride/isolation";
import { HELPER_BEHIND_HINT, helperBehind, helperBehindSaid, noteHelperBehind } from "@/service/helper-drift.ts";

const FOLDERS = { workspace: "/srv/nouride/.nouride/workspace", reads: ["/srv/nouride/.nouride/agents", "/srv/nouride/.nouride/jobs"], credentials: "/srv/nouride/.nouride/agents/shared/.credentials" };

let root: string;
let input: Parameters<typeof helperBehind>[0];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "helper-drift-"));
  mkdirSync(join(root, "install/run"), { recursive: true });
  mkdirSync(join(root, "units"));
  writeFileSync(join(root, "install/run/nouride-run"), "helper of this release");
  writeFileSync(join(root, "root-helper"), "helper of this release");
  for (const [name, text] of Object.entries(helperUnits({ user: "nouride", group: "nouride", folders: FOLDERS }))) writeFileSync(join(root, "units", name), text);
  input = { installDir: join(root, "install"), user: "nouride", folders: FOLDERS, binary: join(root, "root-helper"), unitDir: join(root, "units") };
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  noteHelperBehind([]);
});

describe("what of the root helper is behind", () => {
  test("nothing, where the binary and both units are this install's", async () => {
    expect(await helperBehind(input)).toEqual([]);
  });

  test("the binary, where root's copy is not the one the update put in the install", async () => {
    writeFileSync(join(root, "root-helper"), "helper of an older release");
    expect(await helperBehind(input)).toEqual([join(root, "root-helper")]);
  });

  test("a unit, where the installed one is not what this version writes: the one with no state folder", async () => {
    const service = join(root, "units", "nouride-run@.service");
    const written = helperUnits({ user: "nouride", group: "nouride", folders: FOLDERS })["nouride-run@.service"]!;
    writeFileSync(service, written.replace(/^StateDirectory.*\n/gm, ""));
    expect(await helperBehind(input)).toEqual(["nouride-run@.service"]);
  });

  test("units are not compared where the service user is not known, nor where none is installed", async () => {
    writeFileSync(join(root, "units", "nouride-run.socket"), "older");
    expect(await helperBehind({ ...input, user: null })).toEqual([]);
    rmSync(join(root, "units"), { recursive: true });
    expect(await helperBehind(input)).toEqual([]);
  });

  test("what boot found is said with the way out, and nothing once it is current", () => {
    noteHelperBehind(["/usr/local/lib/nouride-run/nouride-run", "nouride-run@.service"]);
    expect(helperBehindSaid()).toContain("older than this Nouride (/usr/local/lib/nouride-run/nouride-run, nouride-run@.service)");
    expect(helperBehindSaid()).toContain(HELPER_BEHIND_HINT);
    noteHelperBehind([]);
    expect(helperBehindSaid()).toBeNull();
  });
});
