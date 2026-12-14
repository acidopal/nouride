/**
 * What root installed, brought to the release this install carries: the daemon asks, the root helper does it.
 *
 * `nouride update` runs as the service account, which may write none of what root put in place: the helper, its units,
 * the daemon's own unit, the launcher, the system packages' half. Each stayed at the release that last ran
 * `install.sh`, and a person had to run it again as root after an update, in the right order, to find out why every
 * artifact was "not there". The helper now brings them up itself, from files the release signed (`rootset.rs` in
 * `nouride-run`), and this is when it is asked:
 *
 * - **After an update has confirmed itself**, never before: a release that does not come up is put back by the guard,
 *   and it has then installed nothing as root.
 * - **When Nouride starts** and something is behind with no update waiting to confirm: an install whose helper was just
 *   brought up by `install.sh`, a part changed by hand, a confirmation that was cut short.
 *
 * What is still behind after that is kept here, and said by `/health` (the dashboard's Home), `nouride doctor` and
 * `nouride update`. A daemon that is root asks nobody: it refreshes its own helper and unit (`boot/agent-users.ts`,
 * `service/drift.ts`).
 */

import { rootCheckOf, rootCommand, rootInstallOf, type AgentUsers, type RootCheck } from "@nouride/isolation";
import { join, runCommand, statFile } from "@nouride/runtime";
import { HELPER_BEHIND_HINT, helperBehind, noteHelperBehind } from "@/service/helper-drift.ts";
import { PENDING_FILE } from "@/service/update-guard.ts";

/** What the helper said, as a command's run reads it. */
interface Answer {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Where what root installed stands. `current`: nothing to say (also a build of one's own, which carries no signed
 * list, and what a later release installed, which serves this one). `manual`: the helper is from before it could do
 * this. `waiting`: behind, and brought up once the update has confirmed itself. `refused`: behind, and the helper would
 * not install the set this release carries.
 */
export type RootSet =
  | { how: "current"; brought: string[] }
  | { how: "manual" }
  | { how: "waiting"; behind: string[] }
  | { how: "refused"; behind: string[]; why: string };

interface RootSetDeps {
  /** The helper's answer to `check` or `install`, asked over its socket. */
  ask(mode: "check" | "install"): Promise<Answer>;
  /** Whether an update is waiting to confirm itself. */
  pending(): boolean;
  log: { info(message: string, data: Record<string, unknown>): void; error(message: string, data: Record<string, unknown>): void };
}

/** A helper its own install replaced may install parts the one before did not know: asked this many times at most. */
const ROUNDS = 2;

/**
 * Ask what is behind, and have it brought up unless an update is still to confirm itself. Never thrown out of: a helper
 * that does not answer is a refusal with its reason.
 */
async function settleRootSet(deps: RootSetDeps): Promise<RootSet> {
  const brought: string[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const check = await asked(deps, "check").then(rootCheckOf);
    if (check.how === "old") return { how: "manual" };
    if (check.how === "refused") return refused(deps, [], check.why);
    if (check.how !== "behind") return { how: "current", brought };
    if (deps.pending()) {
      deps.log.info("what root installed is from the release before this update: the root helper brings it up once the update has confirmed itself", { release: check.carried, behind: check.behind });
      return { how: "waiting", behind: check.behind };
    }
    const installed = await asked(deps, "install").then(rootInstallOf);
    if (installed.how !== "installed") return refused(deps, check.behind, installed.how === "old" ? "it does not know how" : installed.why);
    brought.push(...installed.installed);
    deps.log.info("what root installed was brought to this release by the root helper", {
      release: check.carried,
      installed: installed.installed,
      ...(installed.restarted.length > 0 ? { restarted: installed.restarted } : {}),
      ...(installed.reloaded ? {} : { hint: "systemctl daemon-reload did not run: the units as written apply after the next boot" }),
      ...(installed.installed.some((place) => place.endsWith("/nouride.service")) ? { note: "Nouride's own unit applies from its next start" } : {}),
    });
    if (installed.unknown.length === 0) return { how: "current", brought };
  }
  return { how: "current", brought };
}

async function asked(deps: RootSetDeps, mode: "check" | "install"): Promise<Answer> {
  return await deps.ask(mode).catch((err: unknown) => ({ exitCode: 1, stdout: "", stderr: err instanceof Error ? err.message : String(err) }));
}

function refused(deps: RootSetDeps, behind: string[], why: string): RootSet {
  // Refused before anything was compared, nothing is known to be behind: what is wrong is the set this install carries.
  const message = behind.length > 0 ? "what root installed is behind this release, and the root helper would not bring it up" : "the root helper refuses the files this install carries for what root installed";
  deps.log.error(message, { why, behind, hint: HELPER_BEHIND_HINT });
  return { how: "refused", behind, why };
}

/** What is behind, as a sentence for a person and its one way out; null when nothing is. */
function rootSetSentence(set: RootSet): { message: string; hint?: string } | null {
  if (set.how === "current") return null;
  if (set.how === "manual") {
    return {
      message: "What root installed for Nouride (its root helper, the units) is from an earlier release, and that helper is from before it could bring them up itself.",
      hint: `${HELPER_BEHIND_HINT} Once: from then on an update brings them up by itself.`,
    };
  }
  if (set.how === "waiting") {
    return { message: `What root installed for Nouride is from the release before this update (${parts(set.behind)}): the root helper brings it up once the update has confirmed itself, within ten minutes.` };
  }
  const why = set.why.replace(/\.$/, "");
  // Refused before anything was compared: the set in the install is what is wrong, and nothing is known to be behind.
  if (set.behind.length === 0) return { message: `The root helper refuses the files this install carries for what root installed: ${why}.`, hint: HELPER_BEHIND_HINT };
  return { message: `What root installed for Nouride is behind this release (${parts(set.behind)}), and the root helper would not bring it up: ${why}.`, hint: HELPER_BEHIND_HINT };
}

/** `nouride-run, nouride.service and 2 more`: the places by their last names. */
function parts(places: readonly string[]): string {
  const names = places.map((place) => place.slice(place.lastIndexOf("/") + 1));
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
}

/**
 * What `check` answered, for `nouride doctor`, which asks for itself and installs nothing. `starts`: whether a start
 * of Nouride would bring it up, which is every case but an update still to confirm itself.
 */
export function rootSetSeen(check: RootCheck, pending: boolean): { level: "ok" | "warn" | "bad"; message: string; hint?: string } | null {
  if (check.how === "none") return null;
  if (check.how === "old") return { level: "bad", ...rootSetSentence({ how: "manual" })! };
  if (check.how === "refused") return { level: "bad", ...rootSetSentence({ how: "refused", behind: [], why: check.why })! };
  if (check.how === "current") return { level: "ok", message: `what root installed (the root helper, the units) is release ${check.carried}'s` };
  if (check.how === "newer") return { level: "ok", message: `what root installed is from a later release (${check.installed ?? "unknown"}) than this Nouride's (${check.carried}), and serves it` };
  if (pending) return { level: "warn", ...rootSetSentence({ how: "waiting", behind: check.behind })! };
  return {
    level: "bad",
    message: `What root installed for Nouride is behind this release (${parts(check.behind)}).`,
    hint: "The root helper brings it up when Nouride starts: `nouride restart`. Still here after that: re-run install.sh as root.",
  };
}

/** An install waits for another one to end, then for systemd to read the units again. */
const ASK_TIMEOUT_MS = 150_000;

/** How the helper is asked over its socket, as a command's run. */
export function askHelper(users: AgentUsers, mode: "check" | "install"): Promise<Answer> {
  return runCommand(rootCommand(users, mode), { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: ASK_TIMEOUT_MS, maxOutputBytes: 16_384 });
}

/** Whether an update in `installDir` is waiting to confirm itself. */
export function updatePending(installDir: string): boolean {
  return statFile(join(installDir, PENDING_FILE)) !== null;
}

/**
 * The helper behind `users`' socket, asked; and where that brought the helper up, the level it serves read again
 * (`again`), so a read through it is no longer refused as one through a helper behind.
 */
export function rootSetThrough(o: {
  users: AgentUsers;
  installDir: string;
  level: number | undefined;
  again(): Promise<number | undefined>;
  log: RootSetDeps["log"];
  /** How the helper is asked; a test's own. */
  ask?: typeof askHelper;
}): () => Promise<RootSet> {
  let level = o.level;
  return async () => {
    const set = await settleRootSet({ ask: (mode) => (o.ask ?? askHelper)(o.users, mode), pending: () => updatePending(o.installDir), log: o.log });
    if (set.how === "current" && set.brought.length > 0) level = await o.again();
    const behind = helperBehind(level);
    noteHelperBehind(behind);
    // A helper that serves less than this Nouride asks and carries nothing it would bring up: a build of one's own.
    return behind && set.how === "current" ? { how: "manual" } : set;
  };
}

let asker: (() => Promise<RootSet>) | null = null;
let found: RootSet = { how: "current", brought: [] };

/** Boot's, where agents' commands go through the helper's socket: how it is asked again once an update has confirmed itself. */
export function rootSetAskedBy(ask: (() => Promise<RootSet>) | null): void {
  asker = ask;
  if (!ask) found = { how: "current", brought: [] };
}

/** Ask now, and keep the answer for whoever says it. Nothing to ask where no helper is asked over a socket. */
export async function bringRootSet(): Promise<RootSet> {
  if (asker) found = await asker();
  return found;
}

/** What is behind as last found, for `/health` and `nouride update`; null when nothing is. */
export function rootSetSaid(): { message: string; hint?: string } | null {
  return rootSetSentence(found);
}

/** What an update just swapped in is told about root's parts, for `nouride update`; null where no helper is asked. */
export function rootSetAfterUpdate(): string | null {
  if (!asker) return null;
  if (found.how === "manual") return `What root installed stays as it is: the root helper here is from before it could bring it up itself. ${HELPER_BEHIND_HINT}`;
  return "What root installed (the root helper, the units) is brought to it by the root helper once the new version has confirmed itself.";
}
