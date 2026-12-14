/**
 * What root installs, as a release carries it: the tarball's `run/`.
 *
 *   run/nouride-run                  the helper (`scripts/build/nouride-run.ts`)
 *   run/root/…                       the templates of the units and the launcher, and the system packages' half
 *   run/root.manifest                the release, the helper's protocol level, and each file's SHA-256
 *   run/root.manifest.sig            the release key's signature over the manifest (`scripts/release/sign-root-set.sh`)
 *
 * After an update the root helper brings what root installed to this set, and only from a manifest signed by a key
 * compiled into it (`rootset.rs`). So the set is made on its own, before the editions are built, by a job that
 * installs no packages: what is signed there is the helper's own source and its two crates, and nothing a dependency
 * of the daemon's could have touched. The editions' builds then pack that set as it is (`NOURIDE_ROOT_SET`).
 *
 *   bun run scripts/build/root-set.ts --out dist/root-set          both architectures, a folder each
 *
 * A build with no set given makes one here, unsigned: a build of one's own, which install.sh installs and no update
 * brings forward. Imports nothing outside this folder, so it runs where nothing was installed.
 */

import { createHash, createPublicKey, verify } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nourideRunFor, rustTarget } from "./nouride-run.ts";

const ROOT = new URL("../..", import.meta.url).pathname;
const TEMPLATES = join(ROOT, "packages/isolation/root/set");
const PKG = join(ROOT, "packages/system-packages/root");
const CRATE = join(ROOT, "packages/isolation/root/nouride-run/src");

export const MANIFEST = "root.manifest";
export const SIGNATURE = "root.manifest.sig";

/** Where each file of the set comes from in this tree, by its path in the set. The helper itself is built, not copied. */
export function rootSetSources(): Record<string, string> {
  const sources: Record<string, string> = {};
  for (const name of readdirSync(TEMPLATES).filter((file) => file.endsWith(".in")).sort()) sources[`root/${name}`] = join(TEMPLATES, name);
  sources["root/pkg/nouride-pkg"] = join(PKG, "nouride-pkg");
  for (const name of readdirSync(join(PKG, "backends")).filter((file) => file.endsWith(".sh")).sort()) sources[`root/pkg/backends/${name}`] = join(PKG, "backends", name);
  for (const name of readdirSync(join(PKG, "systemd")).sort()) sources[`root/pkg/systemd/${name}`] = join(PKG, "systemd", name);
  return sources;
}

/** The helper's protocol level, from its own source: the number the binary in the set answers. */
export function helperLevel(): number {
  const level = /^pub const PROTOCOL: u32 = (\d+);$/m.exec(readFileSync(join(CRATE, "request.rs"), "utf8"))?.[1];
  if (!level) throw new Error("request.rs names no PROTOCOL level");
  return Number(level);
}

/** The keys the helper takes a signature from, as it holds them (`manifest.rs`; a test's own file): 32 bytes each, hex. */
export function helperKeys(from: string = join(CRATE, "manifest.rs")): string[] {
  const source = readFileSync(from, "utf8");
  const list = /pub const KEYS: &\[\[u8; 32\]\] = &\[([\s\S]*?)\];\n/.exec(source)?.[1] ?? "";
  return [...list.matchAll(/\[([^\]]*)\]/g)].map((key) => [...key[1]!.matchAll(/0x([0-9a-f]{2})/g)].map((byte) => byte[1]).join("")).filter((key) => key.length === 64);
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** The manifest of a set in `dir`, for `release`: every file there but the manifest and its signature, by path. */
export function manifestOf(dir: string, release: string, level: number): string {
  const files = (at: string): string[] => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(at, entry.name)) : [join(at, entry.name)]));
  const listed = files("").filter((path) => path !== MANIFEST && path !== SIGNATURE).sort();
  return ["nouride-root 1", `release ${release}`, `level ${level}`, ...listed.map((path) => `file ${sha256(join(dir, path))} ${path}`), ""].join("\n");
}

/** The version this tree builds: the release a set made from it names. */
export function buildVersion(): string {
  return (JSON.parse(readFileSync(join(ROOT, "apps/engine/package.json"), "utf8")) as { version: string }).version;
}

/** A set made in `dir` around the helper at `helper`: its files, and its manifest. Unsigned. */
export function assembleRootSet(dir: string, helper: string, release: string = buildVersion()): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(helper, join(dir, "nouride-run"));
  chmodSync(join(dir, "nouride-run"), 0o755);
  for (const [path, from] of Object.entries(rootSetSources())) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    cpSync(from, join(dir, path));
  }
  writeFileSync(join(dir, MANIFEST), manifestOf(dir, release, helperLevel()));
}

/**
 * Whether a set is whole: its manifest lists exactly its files with their hashes, and its signature, where it has
 * one, is one of the helper's keys' over the manifest. What is wrong with it, or null.
 */
export function rootSetProblem(dir: string, keys: readonly string[] = helperKeys()): string | null {
  if (!existsSync(join(dir, MANIFEST))) return `${dir} has no ${MANIFEST}`;
  const manifest = readFileSync(join(dir, MANIFEST));
  const text = manifest.toString("utf8");
  const release = /^release (\S+)$/m.exec(text)?.[1];
  const level = /^level (\d+)$/m.exec(text)?.[1];
  if (!release || !level) return `${dir}/${MANIFEST} names no release or no level`;
  if (text !== manifestOf(dir, release, Number(level))) return `${dir}/${MANIFEST} does not list the files beside it as they are`;
  if (!existsSync(join(dir, SIGNATURE))) return null;
  const signature = Buffer.from(readFileSync(join(dir, SIGNATURE), "utf8").trim(), "hex");
  // A raw Ed25519 key as the DER a verifier takes: the twelve bytes that say what follows is one.
  const signed = keys.some((key) => verify(null, manifest, createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(key, "hex")]), format: "der", type: "spki" }), signature));
  return signed ? null : `${dir}/${SIGNATURE} is not a signature of any key the helper carries over the manifest beside it`;
}

/**
 * The set a tarball for `target` carries, as a folder: the one a release made and signed, where `NOURIDE_ROOT_SET`
 * names where those are, checked before it is packed; or one made here, unsigned. Null for a target that is not Linux.
 */
export async function rootSetFor(target: string, dist: string): Promise<{ dir: string; signed: boolean } | null> {
  const rust = rustTarget(target);
  if (!rust) return null;
  const given = process.env.NOURIDE_ROOT_SET;
  const dir = given ? join(given, rust) : join(dist, "root-set", rust);
  if (!given) assembleRootSet(dir, await nourideRunFor(target));
  const problem = rootSetProblem(dir);
  if (problem) throw new Error(`what root installs cannot be packed: ${problem}`);
  if (given && /^release (\S+)$/m.exec(readFileSync(join(dir, MANIFEST), "utf8"))?.[1] !== buildVersion()) {
    throw new Error(`what root installs cannot be packed: ${dir} was made for another release than the ${buildVersion()} being built`);
  }
  return { dir, signed: existsSync(join(dir, SIGNATURE)) };
}

/**
 * The set copied into a tarball's `run/`, with the modes its two programs run with. Set here and not trusted from the
 * folder: a set that came through a workflow artifact has lost them, and install.sh takes a helper it cannot run for a
 * release that carries none.
 */
export function packRootSet(dir: string, run: string): void {
  cpSync(dir, run, { recursive: true });
  for (const program of ["nouride-run", "root/pkg/nouride-pkg"]) chmodSync(join(run, program), 0o755);
}

if (import.meta.main) {
  const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : undefined;
  if (!out) {
    console.error("usage: bun run scripts/build/root-set.ts --out <folder>");
    process.exit(2);
  }
  for (const target of ["linux-x64", "linux-arm64"]) {
    const dir = join(out, rustTarget(target)!);
    assembleRootSet(dir, await nourideRunFor(target));
    console.log(`✓ ${dir}: ${readFileSync(join(dir, MANIFEST), "utf8").trim().split("\n").length - 3} files for ${buildVersion()}, level ${helperLevel()} (unsigned until scripts/release/sign-root-set.sh)`);
  }
}
