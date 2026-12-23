/**
 * What a test run makes under the temp folder is gone when it ends, whether a test removed it or not
 * (`tests/temp-dirs.ts`, the suite's preload, and `scripts/test-run.ts`, which `bun run test` runs through).
 *
 * Run here over stand-in test files in a folder of their own, with a temp folder given to the run alone: a folder a
 * test makes and never removes, one made with `tempDir`, one a command it started made, and one made by a command
 * Bun started without being handed an environment, which the file's own folder does not hold and the run's does.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "../../../..");
const PRELOAD = join(import.meta.dir, "../temp-dirs.ts");

let folder: string;
/** The temp folder the stand-in run is given: nothing else writes there. */
let given: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "nr-temp-folders-"));
  given = join(folder, "given");
  mkdirSync(given);
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A stand-in test file that makes three folders, removes none, and writes down where each is. */
const standIn = (name: string) => `import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tempDir } from ${JSON.stringify(PRELOAD)};
test("makes its folders and leaves them", () => {
  const made = [mkdtempSync(join(tmpdir(), "left-behind-")), tempDir("stand-in"), spawnSync("mktemp", ["-d"], { encoding: "utf8" }).stdout.trim()];
  writeFileSync(${JSON.stringify(join(folder, `${name}.made`))}, JSON.stringify({ temp: tmpdir(), made }));
  expect(made.every((dir) => dir.startsWith(tmpdir() + "/"))).toBe(true);
});
`;

/** The stand-in files run as `bun test` runs them, this preload first; what each wrote down, and what is left. */
function run(names: string[], flags: string[]) {
  for (const name of names) writeFileSync(join(folder, `${name}.test.ts`), standIn(name));
  const ran = spawnSync(process.execPath, ["test", ...flags, "--preload", PRELOAD, ...names.map((name) => `./${name}.test.ts`)], { cwd: folder, encoding: "utf8", timeout: 60_000, env: { ...process.env, TMPDIR: given } });
  const files = names.map((name) => JSON.parse(readFileSync(join(folder, `${name}.made`), "utf8")) as { temp: string; made: string[] });
  return { status: ran.status, said: `${ran.stdout}${ran.stderr}`, files, left: readdirSync(given) };
}

describe("what a test file makes under the temp folder and never removes", () => {
  test("is in a folder of the file's own, one for each file as the suite runs them, and gone when the file ends", () => {
    const ran = run(["first", "second"], ["--isolate"]);
    expect({ status: ran.status, passed: ran.said.includes("2 pass") }).toEqual({ status: 0, passed: true });
    const [first, second] = ran.files as [(typeof ran.files)[number], (typeof ran.files)[number]];
    // Each file's temp folder is its own, inside the one the run was given, and everything it made is under it.
    expect([dirname(first.temp), dirname(second.temp)]).toEqual([given, given]);
    expect(first.temp).not.toBe(second.temp);
    for (const file of ran.files) expect(file.made.map((dir) => dir.startsWith(`${file.temp}/`))).toEqual([true, true, true]);
    // Made, and gone: the folders the tests left, and each file's own.
    expect(ran.files.flatMap((file) => [...file.made, file.temp]).filter((dir) => existsSync(dir))).toEqual([]);
    expect(ran.left).toEqual([]);
  });

  test("so in a run without a scope for each file: one folder for the run, gone at its end", () => {
    const ran = run(["first", "second"], []);
    expect(ran.status).toBe(0);
    expect(ran.files.map((file) => dirname(file.temp))).toEqual([given, given]);
    expect(ran.files[0]!.temp).toBe(ran.files[1]!.temp);
    expect(ran.left).toEqual([]);
  });
});

describe("the run as `bun run test` starts it", () => {
  const wrapper = (command: string[]) => spawnSync(process.execPath, ["run", join(ROOT, "scripts/test-run.ts"), ...command], { cwd: folder, encoding: "utf8", timeout: 60_000, env: { ...process.env, TMPDIR: given } });

  test("gives its command a folder of its own under the temp folder, and removes it when the command ends: what any process under it made there", () => {
    // What a command started with the environment the run began with makes: no test file's folder holds it.
    const ran = wrapper(["sh", "-c", 'mktemp -d > /dev/null && echo "temp=$TMPDIR"']);
    expect(ran.status).toBe(0);
    const temp = /^temp=(.+)$/m.exec(ran.stdout)?.[1] ?? "";
    expect(dirname(temp)).toBe(given);
    expect(existsSync(temp)).toBe(false);
    expect(readdirSync(given)).toEqual([]);
  });

  test("removes it for a command that failed too, and passes the command's exit on", () => {
    const ran = wrapper(["sh", "-c", "mktemp -d > /dev/null; exit 3"]);
    expect(ran.status).toBe(3);
    expect(readdirSync(given)).toEqual([]);
  });
});

describe("where the two are", () => {
  test("in what every `bun test` loads first, and in what `bun run test` and the contracts' run go through", () => {
    expect(readFileSync(join(ROOT, "bunfig.toml"), "utf8")).toMatch(/^preload = \[.*"\.\/apps\/engine\/tests\/temp-dirs\.ts".*\]$/m);
    const scripts = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    for (const name of ["test", "test:contracts"]) expect(scripts[name]).toStartWith("bun run scripts/test-run.ts bun test --isolate ");
  });
});
