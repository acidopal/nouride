/**
 * What a release has root install, as its tarballs carry it (`scripts/build/root-set.ts`), and the one job that signs
 * it (`root-set` in the release workflow, `scripts/release/sign-root-set.sh`).
 *
 * The root helper installs a set only where its manifest is signed by a key the helper carries, and every file is the
 * one the manifest names. So the build must list exactly what it packs, name only files the helper knows where to
 * put, and sign with a key the helper has: each of those wrong is a release whose installs say, one by one, that what
 * root installed is behind and cannot be brought forward.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROTOCOL_LEVEL } from "@nouride/isolation";
import { assembleRootSet, buildVersion, helperKeys, helperLevel, MANIFEST, packRootSet, rootSetProblem, rootSetSources, SIGNATURE } from "../../../../scripts/build/root-set.ts";

const ROOT = join(import.meta.dir, "../../../..");
const SIGN = join(ROOT, "scripts/release/sign-root-set.sh");
const ROOTSET_RS = readFileSync(join(ROOT, "packages/isolation/root/nouride-run/src/rootset.rs"), "utf8");

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A set made around a stand-in for the helper, in a folder of the test's own. */
function made(): string {
  const dir = mkdtempSync(join(tmpdir(), "nouride-root-set-"));
  dirs.push(dir);
  writeFileSync(join(dir, "helper"), "a stand-in for the helper");
  assembleRootSet(join(dir, "set"), join(dir, "helper"), "0.8.65");
  return join(dir, "set");
}

/** A key pair of the test's own, and a file holding its public half as the helper's source holds its keys. */
function testKey(dir: string): { pem: string; raw: string; from: string } {
  const pair = generateKeyPairSync("ed25519");
  const raw = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const bytes = raw.match(/../g)!.map((byte) => `0x${byte}`).join(", ");
  const from = join(dir, "..", "keys.rs");
  writeFileSync(from, `pub const KEYS: &[[u8; 32]] = &[[\n    ${bytes},\n]];\n`);
  return { pem: pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString(), raw, from };
}

const sign = (set: string, env: Record<string, string>) => spawnSync("sh", [SIGN, join(set, MANIFEST)], { encoding: "utf8", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...env } });

describe("the set a release carries", () => {
  test("names only files the helper knows where to put, and every one it does", () => {
    // The paths the helper installs, from its own source: each arm of `part`, and the backends by their folder.
    const arms = [...ROOTSET_RS.slice(ROOTSET_RS.indexOf("fn part("), ROOTSET_RS.indexOf("/// One file to have in place")).matchAll(/^\s+"((?:root\/)?[^"]+)" => /gm)].map((arm) => arm[1]!);
    expect(arms).toContain("nouride-run");
    expect(ROOTSET_RS).toContain('path.strip_prefix("root/pkg/backends/")');
    const packed = ["nouride-run", ...Object.keys(rootSetSources())];
    const known = (path: string) => arms.includes(path) || /^root\/pkg\/backends\/[a-z0-9-]+\.sh$/.test(path);
    expect(packed.filter((path) => !known(path))).toEqual([]);
    expect(arms.filter((path) => !packed.includes(path))).toEqual([]);
    expect(packed.filter((path) => path.startsWith("root/pkg/backends/")).length).toBeGreaterThan(0);
  });

  test("lists exactly what it packs, each with its hash, under the release and the helper's own level", () => {
    const set = made();
    const lines = readFileSync(join(set, MANIFEST), "utf8").split("\n");
    expect(lines.slice(0, 3)).toEqual(["nouride-root 1", "release 0.8.65", `level ${PROTOCOL_LEVEL}`]);
    expect(helperLevel()).toBe(PROTOCOL_LEVEL);
    const listed = lines.slice(3).filter(Boolean).map((line) => line.split(" "));
    expect(listed.map(([, , path]) => path)).toEqual(["nouride-run", ...Object.keys(rootSetSources())].sort());
    for (const [kind, hash, path] of listed) {
      expect(kind).toBe("file");
      expect(hash).toBe(createHash("sha256").update(readFileSync(join(set, path!))).digest("hex"));
    }
    expect(rootSetProblem(set)).toBeNull();
    expect(buildVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  test("is refused by the build when a file is not the one listed, or one is there that is not listed", () => {
    const set = made();
    writeFileSync(join(set, "root/nouride.service.in"), "[Service]\nUser=root\n");
    expect(rootSetProblem(set)).toContain("does not list the files beside it as they are");
    const other = made();
    writeFileSync(join(other, "root/extra.in"), "x");
    expect(rootSetProblem(other)).toContain("does not list the files beside it as they are");
    rmSync(join(other, MANIFEST));
    expect(rootSetProblem(other)).toContain(`has no ${MANIFEST}`);
  });

  test("is packed with the modes its programs run with, whatever the folder it came from kept", () => {
    const set = made();
    // As a workflow artifact leaves it: no file runs.
    spawnSync("chmod", ["-R", "a-x,u+rwX", set]);
    const run = join(set, "..", "run");
    packRootSet(set, run);
    expect(statSync(join(run, "nouride-run")).mode & 0o777).toBe(0o755);
    expect(statSync(join(run, "root/pkg/nouride-pkg")).mode & 0o777).toBe(0o755);
    expect(readFileSync(join(run, MANIFEST), "utf8")).toBe(readFileSync(join(set, MANIFEST), "utf8"));
  });
});

describe("signing the set", () => {
  test("writes a signature the helper's key list verifies, over the manifest's exact bytes", () => {
    const set = made();
    const key = testKey(set);
    const done = sign(set, { ROOT_SET_SIGNING_KEY: key.pem, ROOT_SET_KEYS_FROM: key.from });
    expect({ status: done.status, err: done.stderr }).toEqual({ status: 0, err: "" });
    const signature = readFileSync(join(set, SIGNATURE), "utf8");
    expect(signature).toMatch(/^[0-9a-f]{128}\n$/);
    const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(key.raw, "hex")]), format: "der", type: "spki" });
    expect(verify(null, readFileSync(join(set, MANIFEST)), publicKey, Buffer.from(signature.trim(), "hex"))).toBe(true);
    // The build takes it with that key list, and with the helper's own it is nobody's signature.
    expect(rootSetProblem(set, helperKeys(key.from))).toBeNull();
    expect(rootSetProblem(set)).toContain("is not a signature of any key the helper carries");
    // A manifest changed after it was signed is no longer signed.
    writeFileSync(join(set, MANIFEST), readFileSync(join(set, MANIFEST), "utf8").replace("release 0.8.65", "release 9.9.9"));
    expect(rootSetProblem(set, helperKeys(key.from))).not.toBeNull();
  });

  test("refuses a key the helper does not carry, before anything is signed, and never prints the key", () => {
    const set = made();
    const key = testKey(set);
    const done = sign(set, { ROOT_SET_SIGNING_KEY: key.pem });
    expect(done.status).toBe(1);
    expect(done.stderr).toContain("is not a key the helper carries");
    expect(existsSync(join(set, SIGNATURE))).toBe(false);
    expect(done.stdout + done.stderr).not.toContain(key.pem.split("\n")[1]!);
    expect(sign(set, {}).stderr).toContain("ROOT_SET_SIGNING_KEY is not set");
    expect(sign(set, { ROOT_SET_SIGNING_KEY: "not a key" }).stderr).toContain("is not a PEM private key");
  });

  test("the helper's own key list is read as the helper holds it: whole keys, and the script reads the same", () => {
    const keys = helperKeys();
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
    // A second key in the list, as while one is being replaced: both are read, by the build and by the script.
    const dir = mkdtempSync(join(tmpdir(), "nouride-root-keys-"));
    dirs.push(dir);
    mkdirSync(join(dir, "set"));
    const next = testKey(join(dir, "set"));
    const both = join(dir, "both.rs");
    const one = readFileSync(next.from, "utf8");
    writeFileSync(both, one.replace("]];", `], [\n    ${"0x11, ".repeat(31)}0x11,\n]];`));
    expect(helperKeys(both)).toEqual([next.raw, "11".repeat(32)]);
    const set = made();
    expect(sign(set, { ROOT_SET_SIGNING_KEY: next.pem, ROOT_SET_KEYS_FROM: both }).status).toBe(0);
  });
});

describe("the release workflow's job for it", () => {
  const release = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
  const body = release.slice(release.indexOf("\njobs:\n") + "\njobs:\n".length);
  const jobs = new Map(body.split(/^(?= {2}[a-z][a-z-]*:\s*$)/m).map((part): [string, string] => [/^ {2}([a-z][a-z-]*):/.exec(part)?.[1] ?? "", part]));

  test("holds the key, alone, and installs no packages beside it", () => {
    expect([...jobs].filter(([, text]) => text.includes("secrets.ROOT_SET_SIGNING_KEY")).map(([name]) => name)).toEqual(["root-set"]);
    const job = jobs.get("root-set")!;
    expect(job).not.toMatch(/bun install|npm (ci|install)|bun add/);
    expect(job).toContain("bun run scripts/build/root-set.ts --out dist/root-set");
    expect(job).toContain("sh scripts/release/sign-root-set.sh dist/root-set/*/root.manifest");
    // A release with no key stops here: an unsigned set is one no install's helper takes.
    expect(job).toMatch(/if \[ "\$\{GITHUB_REF_TYPE\}" = "tag" \]; then\n\s+error "ROOT_SET_SIGNING_KEY is not set/);
    // And the script it runs imports nothing that an install would have had to put there.
    const script = readFileSync(join(ROOT, "scripts/build/root-set.ts"), "utf8");
    expect([...script.matchAll(/from "([^"]+)"/g)].map((match) => match[1]).filter((from) => !from!.startsWith("node:") && !from!.startsWith("./"))).toEqual([]);
  });

  test("every tarball row waits for it and packs its set as it is, never building the helper again", () => {
    const binaries = jobs.get("binaries")!;
    expect(binaries).toMatch(/needs: \[[^\]]*\broot-set\b[^\]]*\]/);
    expect(binaries).toContain("needs.root-set.result == 'success'");
    expect(binaries).toContain("NOURIDE_ROOT_SET: dist/root-set");
    expect(binaries).not.toContain("rustup");
  });
});
