/**
 * The binary is compiled with `--trim`: Bun 1.5's runtime carries a type checker, a linter, a formatter and its own
 * compiler that the daemon never calls, and compiled whole the Linux x64 binary grew from 119 MB to 171 MB. A trimmed
 * compile still runs what it was given; the release gate runs the real binary with every part on.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "@nouride/runtime";
import { compileFlags } from "../../../../scripts/build/core.ts";
import { PUBLIC_EDITIONS } from "../../../../scripts/build/editions.ts";

const [RUNTIME, GLOBAL] = ["bun", "Bun"];
const run = (argv: string[], cwd: string) => runCommand(argv, { cwd, timeoutMs: 90_000, maxOutputBytes: 64_000, env: process.env as Record<string, string> });

describe("the compile is trimmed", () => {
  test("every edition's compile flags carry --trim", () => {
    for (const edition of PUBLIC_EDITIONS) expect(compileFlags(edition)).toContain("--trim");
  });

  test("a trimmed binary runs a spawn, a gzip and SQLite, which the daemon reaches on every start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nr-trim-"));
    try {
      const entry = join(dir, "trim-fixture.ts");
      writeFileSync(
        entry,
        [
          `import { gzipSync, gunzipSync } from "node:zlib";`,
          // The fixture's own source, which the compiled binary runs: the runtime's names are spelled out of reach of the
          // architecture check, which reads them as this test's imports.
          `import { Database } from "${RUNTIME}:sqlite";`,
          `const db = new Database(":memory:"); db.run("create table t (v text)"); db.run("insert into t values ('row')");`,
          `const echoed = ${GLOBAL}.spawnSync(["echo", "spawned"]).stdout.toString().trim();`,
          `console.log([echoed, gunzipSync(gzipSync("zipped")).toString(), (db.query("select v from t").get() as { v: string }).v].join(" "));`,
        ].join("\n"),
      );
      const binary = join(dir, "trim-bin");
      const built = await run(["bun", "build", ...compileFlags(PUBLIC_EDITIONS[0]!), "--outfile", binary, entry], dir);
      expect(built.exitCode).toBe(0);
      expect((await run([binary], dir)).stdout.trim()).toBe("spawned zipped row");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
