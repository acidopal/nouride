/**
 * The root helper's protocol level, and what each level serves (`docs/contracts/helper-protocol.json`).
 *
 * The helper is root's and outlives the daemon it was installed with: an update's guard, or `nouride update --rollback`,
 * puts an older daemon back in front of a newer helper. So nothing the helper serves is ever changed or taken away, and
 * a daemon asks only "is its level at least mine". Both rest on the number moving when the helper does: a request, a
 * flag or a line of its unit added without the level rising is a helper that says it serves what an older copy of the
 * same level does not, the box that showed every artifact as "not there" and said nothing was behind.
 *
 * So the record lists, level by level, the helper's requests (operations, request frames, its command line's verbs and
 * flags, the lines `info` answers) and its units' directives, read from the sources. What the sources say now is the
 * last level's entry, and every entry holds everything the one before it does. A change is made on purpose:
 *
 *   NOURIDE_WRITE_CONTRACTS=1 bun test apps/engine/tests/contracts/helper-protocol.test.ts
 *
 * after raising `PROTOCOL` (`request.rs`) and `PROTOCOL_LEVEL` (`helper.ts`) by one. Only a level no release carries
 * yet is recorded again in place.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { helperUnits, PROTOCOL_LEVEL } from "@nouride/isolation";
import { rootPartsOnRollback } from "@/modules/update/rollback.ts";

const ROOT = join(import.meta.dir, "../../../..");
const CRATE = join(ROOT, "packages/isolation/root/nouride-run/src");
const RECORD = join(ROOT, "docs/contracts/helper-protocol.json");
const source = (name: string) => readFileSync(join(CRATE, name), "utf8");

interface Level {
  level: number;
  requests: string[];
  unit: string[];
}

/** Every match's first group, in the order written. */
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]!);

/** What a daemon can ask of this helper, from its sources: a name a line, sorted. */
function requests(): string[] {
  const request = source("request.rs");
  const frames = source("frame.rs");
  const main = source("main.rs");
  const serve = source("serve.rs");
  // The operations a request names, the frames a request is made of (before the stream's), the command line the
  // daemon runs, and what `info` answers.
  const ops = all(request, /^\s+b"([a-z]+)" => Op::/gm).map((op) => `op ${op}`);
  const requestFrames = frames.slice(0, frames.indexOf("// The stream, after the request."));
  const kinds = all(requestFrames, /^pub const ([A-Z_]+): u8 = b'/gm).map((kind) => `frame ${kind}`);
  const dispatch = main.slice(main.indexOf("let code = match verb.as_str()"));
  const verbs = [...all(dispatch, /^ {8}"([a-z]+)" => /gm), ...all(dispatch, /^ {8}verb @ \(([^)]*)\)/gm).flatMap((names) => all(names, /"([a-z]+)"/g))].map((verb) => `verb ${verb}`);
  const flags = all(main.slice(main.indexOf("fn parse("), main.indexOf("fn settings(")), /^\s+"(--[a-z0-9-]*)" => /gm).map((flag) => `flag ${flag}`);
  const describe = serve.slice(serve.indexOf("pub fn describe("), serve.indexOf("env!(\"CARGO_PKG_VERSION\")"));
  const info = all(describe, /(?:\\n|")([a-z]+)=\{/g).map((line) => `info ${line}`);
  return [...ops, ...kinds, ...verbs, ...flags, ...info].sort();
}

/** Its units' directives, written for folders that stand for any install's, with the level as a word. */
function unit(): string[] {
  const units = helperUnits({ user: "<user>", group: "<group>", folders: { workspace: "<workspace>", reads: ["<read>"], credentials: "<credentials>" } });
  return Object.entries(units)
    .flatMap(([name, text]) =>
      text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => `${name}: ${line.replace(new RegExp(`^(Environment=NOURIDE_RUN_LEVEL)=${PROTOCOL_LEVEL}$`), "$1=<level>")}`),
    )
    .sort();
}

const rustLevel = () => Number(/^pub const PROTOCOL: u32 = (\d+);$/m.exec(source("request.rs"))?.[1]);
const recorded = () => JSON.parse(readFileSync(RECORD, "utf8")) as Level[];

describe("the root helper's protocol level", () => {
  test("is one number on both sides: the helper's own and the one the daemon asks for", () => {
    expect(rustLevel()).toBe(PROTOCOL_LEVEL);
    // And the wire's version, which daemons before the level compare exactly, is the one it always was.
    expect(/^pub const WIRE: &str = "(\d+)";$/m.exec(source("request.rs"))?.[1]).toBe("1");
  });

  test("the sources are read: the requests a daemon has always made are among them", () => {
    // A refactor that moved what the patterns read would empty the record and pass every comparison below.
    const now = requests();
    for (const known of ["op run", "op info", "op remove", "frame WRITABLE", "verb exec", "verb get", "verb put", "verb revoke", "flag --under", "flag --if-sha256", "info protocol", "info level"]) expect(now).toContain(known);
    expect(unit().some((line) => line.startsWith("nouride-run@.service: StateDirectory="))).toBe(true);
    expect(unit()).toContain("nouride-run@.service: Environment=NOURIDE_RUN_LEVEL=<level>");
  });

  test("what the helper serves now is what its level's entry records: a change raises the level", () => {
    const now: Level = { level: PROTOCOL_LEVEL, requests: requests(), unit: unit() };
    if (process.env.NOURIDE_WRITE_CONTRACTS === "1") {
      const before = recorded().filter((entry) => entry.level < PROTOCOL_LEVEL);
      writeFileSync(RECORD, `${JSON.stringify([...before, now], null, 2)}\n`);
    }
    const levels = recorded();
    expect(levels.map((entry) => entry.level)).toEqual(levels.map((_, i) => i + 1));
    expect(levels.at(-1)).toEqual(now);
  });

  test("every level serves everything the one before it did: nothing is changed or taken away", () => {
    const levels = recorded();
    for (const [i, entry] of levels.entries()) {
      const before = levels[i - 1];
      if (!before) continue;
      expect({ level: entry.level, gone: before.requests.filter((line) => !entry.requests.includes(line)) }).toEqual({ level: entry.level, gone: [] });
      expect({ level: entry.level, gone: before.unit.filter((line) => !entry.unit.includes(line)) }).toEqual({ level: entry.level, gone: [] });
    }
  });
});

describe("what a rollback leaves in place", () => {
  /**
   * `nouride update --rollback` and the update guard put the build back and never what root installed, which the helper
   * brought to the later release. So the daemon put back talks to the later release's root parts, and each handshake an
   * older daemon holds to one exact number stays that number for good: what is added is added beside it.
   */
  test("the helper's wire version is 1 for good: a daemon from before the level refuses any other", () => {
    expect(source("request.rs")).toMatch(/^pub const WIRE: &str = "1";$/m);
  });

  test("the system packages' helper speaks protocol 1 for good: every daemon refuses any other", () => {
    const script = readFileSync(join(ROOT, "packages/system-packages/root/nouride-pkg"), "utf8");
    const client = readFileSync(join(ROOT, "packages/system-packages/src/protocol.ts"), "utf8");
    expect(script).toMatch(/^PROTOCOL=1$/m);
    expect(client).toMatch(/^const PACKAGE_PROTOCOL = 1;$/m);
  });

  test("the rollback's preview says root's parts stay, where there are any", () => {
    expect(rootPartsOnRollback(true)).toContain("stays as it is: it serves the versions before it too");
    expect(rootPartsOnRollback(false)).toBeNull();
  });
});
