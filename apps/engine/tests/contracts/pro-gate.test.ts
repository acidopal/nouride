/**
 * The Pro code is gated: tested, typechecked and linted when the whole suite is asked for on a commit of this
 * repository, once a release, and before a tag builds a Pro edition from it.
 *
 * The Box editions are built from `internals/pro` — pairing, licensing, onboarding, the update source, multi-user,
 * sign-in, flash — and until 0.7.9 no CI or release step tested, typechecked or linted any of it: `verify` checks out
 * no submodule, so about 215 Pro tests and the engine's drift tests against the plugins skipped, the lints globbed only
 * `{apps,packages}`, and `binaries` checked the code out only to build it.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lintedFiles, proProjects } from "../../../../scripts/lint-sources.ts";

const ROOT = join(import.meta.dir, "../../../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const CHECKED_OUT = existsSync(join(ROOT, "internals/pro/package.json"));

/** Each job's text, by name: the lines under `jobs:` from one two-space key to the next. */
function jobs(text: string): Map<string, string> {
  const body = text.slice(text.indexOf("\njobs:\n") + "\njobs:\n".length);
  const parts = body.split(/^(?= {2}[a-z][a-z-]*:\s*$)/m);
  return new Map(parts.map((part): [string, string] => [/^ {2}([a-z][a-z-]*):/.exec(part)?.[1] ?? "", part]).filter(([name]) => name));
}

/** The shell of one step's `run: |` block, as the runner gets it. */
function runOf(job: string, step: string): string {
  const lines = job.slice(job.indexOf(`- name: ${step}`)).split("\n");
  const start = lines.findIndex((line) => /^\s+run: \|$/.test(line));
  const indent = /^(\s*)/.exec(lines[start + 1]!)![1]!.length;
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && /^(\s*)/.exec(line)![1]!.length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

describe("ci.yml", () => {
  const job = jobs(read(".github/workflows/ci.yml")).get("verify-private") ?? "";
  // The Pro checks themselves, in nouverse/nouride-pro since the main repository went public (2026-11-06).
  const proVerify = existsSync(join(ROOT, "internals/pro/.github/workflows/verify.yml")) ? read("internals/pro/.github/workflows/verify.yml") : null;

  test("verifies the Pro code when the suite is asked for, in nouverse/nouride-pro, whose logs are private", () => {
    // With `verify`, and only in nouverse's own repository: a fork holds no token (workflow-repository.test.ts).
    expect(job).toMatch(/^ {4}if: \$\{\{ github\.event_name == 'workflow_dispatch' && github\.repository_owner == 'nouverse' \}\}$/m);
    expect(job).toContain('gh workflow run verify.yml --repo nouverse/nouride-pro -f ref="${GITHUB_SHA}"');
    // Its conclusion decides this job: anything but success fails it.
    expect(job).toContain('[ "${conclusion}" = "success" ] ||');
    // Nothing of Pro's is checked out or run here.
    expect(job).not.toContain("internals/pro");
  });

  test.skipIf(proVerify === null)("and that run checks everything over it: the lints, the Pro half of the suite, and a Pro build", () => {
    const pro = jobs(proVerify!);
    expect([...pro.keys()]).toEqual(["lint", "suite", "edition", "verify"]);
    for (const [name, step] of [["lint", "bun run lint:check"], ["suite", 'bun run test:pro --shard="${PART}/2"'], ["edition", "bun run build:pro --pro --bundle-only"]] as const) {
      expect(pro.get(name)).toContain(`      - run: ${step}\n`);
      // The submodules at the commits the main repository pins, not their branches' tips.
      expect(pro.get(name)).toContain("ref: ${{ steps.pins.outputs.pro }}");
      expect(pro.get(name)).toContain("ref: ${{ steps.pins.outputs.nougate }}");
    }
    // A machine for each part, each to its end, and one name for all of it: what a failed part is run again under.
    expect(pro.get("suite")).toContain("      fail-fast: false\n      matrix:\n        part: [1, 2]\n");
    expect(pro.get("verify")).toContain("    needs: [lint, suite, edition]\n");
    // Never the whole suite, in parts or not: the tests that read nothing under `internals/` have their answer from
    // the pull request's own check, and were this run's twenty minutes and its reds.
    expect(proVerify).not.toMatch(/- run: bun run test(:parts)?( |$)/m);
  });

  test("the Pro half is `bun run test:pro`: the Pro tree's tests and the ones scripts/pro-half.ts picks, run as the suite is", () => {
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["test:pro"]).toBe("bun run scripts/pro-half.ts bun run scripts/test-run.ts bun test --isolate --only-failures --timeout=30000");
  });

  test("a missing token fails the job rather than skipping it", () => {
    const run = spawnSync("sh", ["-c", runOf(job, "The Pro checks in nouverse/nouride-pro, for this commit")], { encoding: "utf8", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", GH_TOKEN: "" } });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("::error::RELEASES_REPO_TOKEN is not set");
  });
});

describe("ci.yml takes up the commit's run of the Pro checks, and waits for it to end", () => {
  const job = jobs(read(".github/workflows/ci.yml")).get("verify-private") ?? "";
  const step = runOf(job, "The Pro checks in nouverse/nouride-pro, for this commit");

  /**
   * The step, with a `gh` that answers as GitHub does over a run's life and a `sleep` that does not wait. `found` is
   * the commit's newest run as the step asks for it, `<id> <attempt> <status> <conclusion>`, or nothing for none.
   * `asks` is what each ask of how the run is gets answered: `<status> <conclusion> <attempt>`, or `fail` for a
   * request that fails. The last one is repeated. `calls` is every `gh` the step ran, by its first words.
   */
  function waited(asks: string[], found = "", rerun = 0): { status: number | null; out: string; asked: number; calls: string[] } {
    const dir = mkdtempSync(join(tmpdir(), "pro-gate-"));
    try {
      asks.forEach((line, at) => writeFileSync(join(dir, `answer-${at + 1}`), line));
      writeFileSync(
        join(dir, "gh"),
        [
          "#!/bin/sh",
          `echo "$1 $2 $3" >> "${dir}/calls"`,
          'case "$1 $2" in',
          '  "workflow run") exit 0 ;;',
          // Asked twice: for the commit's newest run with its attempt, then for the one just started.
          `  "run list") case "$*" in *attempt*) printf '%s' "${found}" ;; *) echo 77 ;; esac ;;`,
          `  "run rerun") exit ${rerun} ;;`,
          // What the step replaced: it gives up, as it did on the day this was written.
          '  "run watch") exit 1 ;;',
          '  "run view")',
          `    n=$(($(cat "${dir}/asked" 2>/dev/null || echo 0) + 1)); echo "$n" > "${dir}/asked"`,
          `    [ -f "${dir}/answer-$n" ] || n=${asks.length}`,
          `    line=$(cat "${dir}/answer-$n")`,
          '    [ "$line" = fail ] && exit 1',
          '    echo "$line" ;;',
          "esac",
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      // `-e`, as the runner's shell has it: a command that fails ends the step unless the step says otherwise.
      const run = spawnSync("sh", ["-e", "-c", step], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH ?? "/usr/bin:/bin"}`, GH_TOKEN: "t", GITHUB_SHA: "abc" } });
      const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n").filter((call) => !call.startsWith("run view") && !call.startsWith("run list"));
      return { status: run.status, out: run.stdout + run.stderr, asked: existsSync(join(dir, "asked")) ? Number(readFileSync(join(dir, "asked"), "utf8")) : 0, calls };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("none yet: one is started, and waited for through a request that fails and a run still at work, to its own conclusion", () => {
    const passed = waited(["fail", "queued  1", "in_progress  1", "fail", "in_progress  1", "completed success 1"]);
    expect(passed.calls).toEqual(["workflow run verify.yml"]);
    expect(passed.out).toContain("the Pro checks: success");
    expect(passed.status).toBe(0);
    expect(passed.asked).toBe(6);
  });

  test("a run that ends any other way fails the job, by what it ended as", () => {
    for (const ended of ["failure", "cancelled", "timed_out"]) {
      const failed = waited(["in_progress  1", `completed ${ended} 1`]);
      expect(failed.out, ended).toContain(`::error::the Pro checks ended '${ended}'`);
      expect(failed.status, ended).toBe(1);
    }
  });

  test("a run that never ends fails the job after its 55 minutes, and is not read as ended with nothing", () => {
    const never = waited(["in_progress  1"]);
    expect(never.out).toContain("::error::the Pro checks had not ended after 55 minutes (their run is 77 in nouverse/nouride-pro).");
    expect(never.out).not.toContain("ended ''");
    expect(never.status).toBe(1);
    // Two hundred and twenty asks, fifteen seconds apart: inside the job's sixty minutes.
    expect(never.asked).toBe(220);
    expect(step).toContain("sleep 15");
    expect(job).toContain("timeout-minutes: 60");
  });

  test("passed already on this commit: taken as it is, nothing is started and nothing run again", () => {
    const taken = waited(["completed success 1"], "41 1 completed success");
    expect(taken.calls).toEqual([]);
    expect(taken.out).toContain("the Pro checks passed on this commit already (run 41 in nouverse/nouride-pro)");
    expect(taken.status).toBe(0);
  });

  // What running this job again is for: a part of the Pro half that went red is run again alone.
  test("failed on this commit: its failed jobs are run again, not every job, and the attempt before is not read as the new one's end", () => {
    const again = waited(["completed failure 1", "queued  2", "in_progress  2", "completed success 2"], "41 1 completed failure");
    expect(again.calls).toEqual(["run rerun 41"]);
    expect(step).toContain('gh run rerun "${run}" --repo nouverse/nouride-pro --failed');
    expect(again.out).toContain("the Pro checks: success");
    expect(again.status).toBe(0);
    expect(again.asked).toBe(4);
    // Red a second time is red.
    const still = waited(["completed failure 1", "completed failure 2"], "41 1 completed failure");
    expect(still.out).toContain("::error::the Pro checks ended 'failure'");
    expect(still.status).toBe(1);
  });

  test("at work on this commit: that run is waited for, and no second one started beside it", () => {
    const joined = waited(["in_progress  1", "completed success 1"], "41 1 in_progress ");
    expect(joined.calls).toEqual([]);
    expect(joined.out).toContain("the Pro checks are at work on this commit (run 41 in nouverse/nouride-pro)");
    expect(joined.status).toBe(0);
  });

  test("cancelled, or failed and refused a second run: nothing to take up, so a new run is started", () => {
    expect(waited(["completed success 1"], "41 1 completed cancelled").calls).toEqual(["workflow run verify.yml"]);
    const refused = waited(["completed success 1"], "41 3 completed failure", 1);
    expect(refused.calls).toEqual(["run rerun 41", "workflow run verify.yml"]);
    expect(refused.status).toBe(0);
  });
});

describe("release.yml", () => {
  const all = jobs(read(".github/workflows/release.yml"));

  test("runs the same gate on a tag that builds a Pro edition, unless ci.yml's already passed on that commit", () => {
    const verify = all.get("verify-private") ?? "";
    expect(verify).toContain("needs.guard-visibility.outputs.private_variants != ''");
    expect(verify).toContain("needs.guard-visibility.outputs.ci_private_green != 'yes'");
    for (const step of ["bun run lint:check", "bun run test", "bun run build:pro --pro --bundle-only"]) expect(verify).toContain(`- run: ${step}`);
    // Green only when that job passed, not when the run it was in was green with the job skipped.
    expect(all.get("guard-visibility")).toContain(`--jq '.jobs[] | select(.conclusion == "success") | .name'`);
    expect(all.get("guard-visibility")).toContain("grep -qxF 'ci.yml:verify-private';");
  });

  // `images` builds only the Pro image since 0.7.20; the public ones are built from kits in nouverse/nouride.
  for (const name of ["binaries", "images"]) {
    test(`builds no Pro row of ${name} from code that did not pass it — and the public rows do not wait on it`, () => {
      const job = all.get(name) ?? "";
      // The tarballs wait on one job more: what root installs, built and signed before any row packs it.
      expect(job).toContain(`needs: [verify, verify-private, guard-visibility${name === "binaries" ? ", root-set" : ""}]`);
      // The job still runs when the gate failed, for its public rows; the Pro rows stop at their first step.
      expect(job).not.toContain("needs.verify-private.result == 'success' &&");
      expect(job).toContain("- name: The Pro code passed its gate\n        if: matrix.private");
      const gate = runOf(job, "The Pro code passed its gate");
      const result = (value: string) => spawnSync("sh", ["-c", gate], { encoding: "utf8", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", RESULT: value } }).status;
      expect(result("success")).toBe(0);
      // Skipped only because ci.yml's run of it passed on this commit.
      expect(result("skipped")).toBe(0);
      expect(result("failure")).toBe(1);
      expect(result("cancelled")).toBe(1);
    });
  }
});

describe("the Pro half's release.yml", () => {
  // Found on a release: ci.yml had passed on the tagged commit, so the Pro half skipped `verify`, and GitHub then skipped
  // every job downstream of it that had no condition of its own. `build` had one and ran; `sign` and `boxes` did not, so
  // CHECKSUMS-pro went out with no signature and no box would install the release.
  const proRelease = "internals/pro/.github/workflows/release.yml";
  const pro = existsSync(join(ROOT, proRelease)) ? jobs(read(proRelease)) : null;

  test.skipIf(!pro)("signs and publishes to boxes after a build that ran with verify skipped", () => {
    expect(pro!.get("build")).toContain("needs.verify.result == 'skipped'");
    for (const [name, upstream] of [["sign", "build"], ["boxes", "sign"]] as const) {
      const job = pro!.get(name) ?? "";
      expect({ name, condition: /^ {4}if: .*$/m.exec(job)?.[0] ?? "" }).toEqual({
        name,
        condition: expect.stringContaining(`!cancelled() && needs.${upstream}.result == 'success'`),
      });
    }
  });
});

describe("the lints", () => {
  test("read the Pro code when it is there, and never the LLM gateway's", async () => {
    const files = (await lintedFiles(ROOT, ["ts", "tsx"])).map((path) => path.slice(ROOT.length + 1));
    expect(files.some((file) => file.startsWith("internals/nougate/"))).toBe(false);
    expect(files.some((file) => file.includes("/node_modules/"))).toBe(false);
    expect(files.some((file) => file.startsWith("internals/pro/"))).toBe(CHECKED_OUT);
  });

  test.skipIf(!CHECKED_OUT)("typecheck every Pro project it has, and name the packages it has none for", () => {
    const { projects, uncovered } = proProjects(ROOT);
    expect(projects).toContain("internals/pro/packages/oauth");
    expect(projects).toContain("internals/pro/packages/build-pro/flash");
    // A package is either a project or said to have none; never neither.
    for (const pkg of ["internals/pro/packages/appliance", "internals/pro/packages/multi-user", "internals/pro/packages/oauth"]) {
      expect(projects.some((project) => project === pkg || project.startsWith(`${pkg}/`)) !== uncovered.includes(pkg)).toBe(true);
    }
  });

  test("ask nothing of a clone without the submodule", () => {
    const empty = mkdtempSync(join(tmpdir(), "nouride-no-pro-"));
    try {
      expect(proProjects(empty)).toEqual({ projects: [], uncovered: [] });
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test("check-types reads that list", () => {
    expect(read("scripts/check-types.ts")).toContain("...PRO.projects]");
  });
});
