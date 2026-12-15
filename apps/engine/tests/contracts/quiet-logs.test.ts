/**
 * What a run of the suite writes of the daemon's log (apps/engine/tests/quiet-logs.ts): its lines below an error are
 * left out, so the lines that say which test failed are not buried in tens of thousands of them, and an error line is
 * kept, as it is the one that can say why a test failed.
 */

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../temp-dirs.ts";

const ROOT = join(import.meta.dir, "../../../..");

test("a test's info and warn log lines are not in the output, and an error line is", () => {
  const dir = tempDir("quiet-logs");
  const file = join(dir, "logs.test.ts");
  writeFileSync(
    file,
    [
      'import { expect, test } from "bun:test";',
      `import { createLogger } from ${JSON.stringify(join(ROOT, "packages/shared/src/logger.ts"))};`,
      'test("logs", () => {',
      '  const log = createLogger("x");',
      '  log.info("an info line"); log.warn("a warn line"); log.error("an error line");',
      "  console.log('plain output');",
      "  expect(1).toBe(1);",
      "});",
    ].join("\n"),
  );
  const run = spawnSync("bun", ["test", file], { cwd: ROOT, env: { ...process.env, TMPDIR: dir }, encoding: "utf8" });
  const out = `${run.stdout}${run.stderr}`;
  expect(run.status).toBe(0);
  expect(out).toContain("plain output");
  expect(out).toContain("an error line");
  expect(out).not.toContain("an info line");
  expect(out).not.toContain("a warn line");
});
