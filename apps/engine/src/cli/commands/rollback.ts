/**
 * `nouride update --rollback` — the version before this one, back. `modules/update/rollback.ts` has the why.
 *
 * Local, like `db restore`, and for the same reason: it replaces what a running daemon holds open. Without `--apply`
 * it says what it would do — which build, and whether the database goes back to the snapshot taken before the update
 * migrated it, with what that loses — and changes nothing. A build from before 0.8.19 gets the secrets as it reads them,
 * which needs the store's key: opened in the preview too, so a key that is not here is said before anything is done.
 * A license it would not start beside is put aside for it.
 */

import { fileExistsSync, join, runCommand } from "@nouride/runtime";
import { SecretError } from "@nouride/secrets";
import { HELPER_BINARY } from "@nouride/isolation";
import { openCommandSecretStore } from "@/boot/secret-store.ts";
import { hasFlag, BOLD, DIM, GREEN, RESET, YELLOW, emit, fail, say } from "@nouride/cli-kit";
import { startHint } from "@/service/hints.ts";
import { loadConfig } from "@/cli/load-config.ts";
import { refuseWhileRunning } from "@/cli/commands/db.ts";
import { EDITION, editionName } from "@/commons/build.ts";
import { VERSION } from "@/commons/version.ts";
import { backupDirFor } from "@/commons/backup-dir.ts";
import { listBackups, restoreDatabase } from "@/db/backup.ts";
import { defaultConfigPath } from "@/modules/config/global/index.ts";
import { identityOn, putLicenseAside } from "@/modules/license/index.ts";
import { rolledBackFrom } from "@/modules/update/confirm.ts";
import { installDirFor } from "@/modules/update/facts.ts";
import { applyRollback, editionKept, keptBuild, planRollback, readsPlainSecrets, rollbackRefusal, rootPartsOnRollback, stopsAtLicense, swapBack } from "@/modules/update/rollback.ts";

const minute = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

export async function rollback(args: string[]): Promise<void> {
  const { config, source } = await loadConfig();
  const dataDir = config.daemon.dataDir;
  const installDir = installDirFor(dataDir);
  const kept = keptBuild(installDir);
  if (!kept) {
    fail("There is no previous build to go back to.", `An update keeps the build it replaces in ${join(installDir, ".nouride-previous")}; there is none here.`);
  }
  // Not recorded by `install.sh`, which does not run, as root, a binary the service account can rewrite. This runs
  // as that account already.
  if (!kept.version || !kept.edition) {
    const said = await buildOf(join(installDir, ".nouride-previous", "nouride"));
    kept.edition = editionKept(kept, said.edition, EDITION, rolledBackFrom(installDir));
    kept.version ??= said.version;
  }
  const refusal = rollbackRefusal(kept, VERSION, EDITION);
  if (refusal) fail(refusal, "Install the version you want with install.sh, then put its database back: nouride db list");

  const where = backupDirFor(config.daemon);
  const plan = planRollback(kept, listBackups(dataDir, "dir" in where ? where.dir : undefined));
  const [from, to] = namedBuilds({ version: VERSION, edition: EDITION }, plan, "the previous build");
  say(`${BOLD}${from} → ${to}${RESET} ${DIM}kept since ${minute(plan.putAsideAt)}${RESET}`);
  say(`  files     ${plan.names.join(", ")}, swapped with this build's, which is kept, so this goes forward again`);
  if (plan.snapshot) {
    say(`  database  ${plan.snapshot.name}, taken before the update migrated it`);
    say(`  ${YELLOW}what happened since ${minute(plan.snapshot.at)} is lost: conversations, turns, memory changes, jobs${RESET}`);
  } else {
    say(`  database  as it is (nothing was migrated since the build was put aside)`);
  }
  const secrets = readsPlainSecrets(plan.version) && fileExistsSync(join(dataDir, "secrets.enc")) ? await plainSecrets(dataDir, source, to) : null;
  if (secrets !== null) say(`  secrets   written as secrets.json, the only form ${to} reads; the encrypted store stays, for coming forward again`);
  const license = stopsAtLicense(plan) && identityOn(dataDir)?.kind === "server";
  if (license) say(`  license   put aside, as ${to} does not start beside one; the next version that does takes it back`);
  const rootParts = rootPartsOnRollback(fileExistsSync(HELPER_BINARY));
  if (rootParts) say(`  root's    ${rootParts}`);
  emit({ to: plan.version, from: VERSION, files: plan.names, snapshot: plan.snapshot, secrets: secrets !== null, license, applied: false });
  if (!hasFlag(args, "--apply")) {
    say();
    return say(`${DIM}nouride update --rollback --apply does it, with the daemon stopped.${RESET}`);
  }

  refuseWhileRunning(dataDir);
  try {
    const done = applyRollback(plan, {
      installDir,
      dbPath: join(dataDir, "nouride.db"),
      currentVersion: VERSION,
      currentEdition: EDITION,
      swapBack,
      restoreDatabase,
      plainSecrets: secrets === null ? null : { path: join(dataDir, "secrets.json"), text: secrets },
      ...(license ? { putLicenseAside: () => putLicenseAside(dataDir) } : {}),
    });
    say();
    say(`${GREEN}✓${RESET} on ${to}: ${done.swapped.join(", ")} put back${done.restored?.ok ? ", and the database with them" : ""}`);
    if (done.restored?.ok && done.restored.replaced) say(`${DIM}  the database it replaced is at ${done.restored.replaced}${RESET}`);
    if (done.secrets) say(`${DIM}  the secrets are in secrets.json for ${to} (0600, values not shown)${RESET}`);
    say(`${DIM}  ${done.skipped ? `v${VERSION} is not taken again by an automatic update. ` : ""}${startHint()}${RESET}`);
    emit({ to: plan.version, from: VERSION, files: done.swapped, snapshot: plan.snapshot, secrets: done.secrets, license: done.license, applied: true, replaced: done.restored?.ok ? done.restored.replaced : null });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

/**
 * The store as `secrets.json` holds it, for a build from before 0.8.19: opened with the store's key, or refused before
 * anything is done when the key is not here. Root's key file reaches the CLI through the launcher (`install.sh`).
 */
async function plainSecrets(dataDir: string, source: string | null | undefined, to: string): Promise<string> {
  try {
    return (await openCommandSecretStore({ dataDir, configPath: source ?? defaultConfigPath() })).plainCopy();
  } catch (err) {
    if (!(err instanceof SecretError)) throw err;
    return fail(`${to} reads the secrets only as secrets.json, and the store cannot be opened here: ${err.message}`, "Run it as root (sudo nouride update --rollback), whose file holds the store's key, or with NOURIDE_ENCRYPTION_KEY set.");
  }
}

/**
 * What a build says it is, each half null where it does not say: a build that does not run says neither, and one from
 * before it told its edition says only its version.
 */
export async function buildOf(binary: string): Promise<{ version: string | null; edition: string | null }> {
  try {
    const run = await runCommand([binary, "version", "--json"], { cwd: join(binary, ".."), timeoutMs: 10_000, maxOutputBytes: 4_000, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } });
    return run.exitCode === 0 ? readBuild(run.stdout.trim()) : { version: null, edition: null };
  } catch {
    return { version: null, edition: null };
  }
}

/** The answer of `nouride version --json`: its envelope, or the version on a line of its own from a build before that. Pure. */
export function readBuild(printed: string): { version: string | null; edition: string | null } {
  let said: { version?: unknown; edition?: unknown } = {};
  try {
    said = (JSON.parse(printed) as { data?: typeof said }).data ?? {};
  } catch {
    said = { version: printed.split("\n")[0] };
  }
  return {
    version: typeof said.version === "string" && /^v?\d+\.\d+\.\d+\S*$/.test(said.version) ? said.version : null,
    edition: typeof said.edition === "string" && editionName(said.edition) ? said.edition : null,
  };
}

/** The build that runs and the one going in, as a line names them: with their editions where those differ. */
export function namedBuilds(current: { version: string; edition: string }, other: { version: string | null; edition: string | null }, unnamed: string): [string, string] {
  const [from, to] = [`v${current.version}`, other.version ? `v${other.version.replace(/^v/, "")}` : unnamed];
  const [left, right] = [editionName(current.edition), editionName(other.edition ?? "")];
  return left && right && left !== right ? [`${from} (${left})`, `${to} (${right})`] : [from, to];
}
