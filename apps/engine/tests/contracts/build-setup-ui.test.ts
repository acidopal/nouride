/**
 * A build that carries the appliance plugin installs the private tree and rebuilds the setup console's page first.
 *
 * The steps looked for the plugin in a folder it had left, one level above where the private packages are kept now, so
 * they were skipped without a word: the committed page stood in, and nothing was installed. Nothing needed the install
 * until the plugin took a package of this repository as a copy. Then the Pro image stopped at
 * `Could not resolve: "@nouride/rate-limit"`, and so would every Pro tarball of a release, whose job installs nothing
 * there itself.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APPLIANCE, OAUTH, type EditionSpec } from "../../../../scripts/build/edition.ts";
import { setupUiSteps } from "../../../../scripts/build/setup-ui.ts";

const ROOT = join(import.meta.dir, "../../../..");
const CHECKED_OUT = existsSync(join(ROOT, "internals/pro/package.json"));
const PLUGIN = APPLIANCE.pkgDir ?? APPLIANCE.dir;
const edition = (...bundles: EditionSpec["bundles"]): EditionSpec => ({ id: "t", flag: "--t", bundles, banner: [], public: false });

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A tree with the plugin where the edition's record says it is. */
function tree(): string {
  const root = mkdtempSync(join(tmpdir(), "nr-setup-ui-"));
  dirs.push(root);
  mkdirSync(join(root, PLUGIN), { recursive: true });
  writeFileSync(join(root, PLUGIN, "package.json"), "{}");
  return root;
}

describe("what a build runs for the private tree", () => {
  test("with the plugin carried and checked out: that tree's frozen install, then the page, each in its own folder", () => {
    const root = tree();
    expect(setupUiSteps(edition(APPLIANCE), root)).toEqual([
      { cmd: ["bun", "install", "--frozen-lockfile"], label: "internals/pro install", cwd: join(root, "internals/pro") },
      { cmd: ["bun", "run", "build:ui"], label: "setup-ui build", cwd: join(root, "internals/pro/packages/appliance") },
    ]);
  });

  test("an edition that does not carry the plugin runs nothing, checked out or not", () => {
    expect(setupUiSteps(edition(OAUTH), tree())).toEqual([]);
    expect(setupUiSteps(edition(), tree())).toEqual([]);
  });

  test("a clone without the private tree runs nothing: the committed page stands in", () => {
    const root = mkdtempSync(join(tmpdir(), "nr-setup-ui-"));
    dirs.push(root);
    expect(setupUiSteps(edition(APPLIANCE), root)).toEqual([]);
  });

  test.skipIf(!CHECKED_OUT)("in this checkout the steps are found: the plugin is where its record says, with a page to build", () => {
    const steps = setupUiSteps(edition(APPLIANCE), ROOT);
    expect(steps.map((step) => step.label)).toEqual(["internals/pro install", "setup-ui build"]);
    expect(existsSync(join(steps[0]!.cwd, "bun.lock"))).toBe(true);
    const scripts = (JSON.parse(readFileSync(join(steps[1]!.cwd, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts;
    expect(scripts?.["build:ui"]).toBeDefined();
  });

  test("the build runs them before it bundles anything", () => {
    const core = readFileSync(join(ROOT, "scripts/build/core.ts"), "utf8");
    expect(core).toContain("for (const step of setupUiSteps(edition, ROOT)) await run(step.cmd, step.label, undefined, step.cwd);");
    const main = core.slice(core.indexOf("export async function runBuild("));
    expect(main.indexOf("await buildApplianceSetupUi(edition);")).toBeGreaterThan(-1);
    expect(main.indexOf("await buildApplianceSetupUi(edition);")).toBeLessThan(main.indexOf("await mkdir(DIST"));
  });
});
