/**
 * Where `nouride-run` is, how the daemon reaches it, and whether it may (`root/nouride-run`, the RFC's §2).
 *
 * Decided once, at boot, from what can be read: the platform, whether this is a container, whether the daemon is root,
 * whether the helper is installed, and what the helper says it serves. Every answer comes with a reason a person can
 * act on, said at boot and by `doctor` — commands that run beside the daemon are never passed off as isolated.
 */

/** Root's, outside the install: a binary the service user could replace would be root's for the taking. */
export const HELPER_BINARY = "/usr/local/lib/nouride-run/nouride-run";
export const HELPER_SOCKET = "/run/nouride-run.sock";
/** The wire's version, which the helper's `info` names as `protocol=`: frozen, as `WIRE` is in the helper's `request.rs`. */
const WIRE = "1";
/**
 * The protocol level this daemon asks of the helper: `PROTOCOL` in its `request.rs`, which a test holds this to. The
 * helper answers its own as `level=`, raised with every request, flag or unit need it gains and never lowered, so a
 * helper at or above this one serves this daemon, and one below it was left behind by an update.
 */
export const PROTOCOL_LEVEL = 3;

/**
 * The folders the helper's rules cover, from the daemon's config. Written into its unit (`helperUnits`) and asked back
 * at boot: a helper serving other folders than the config names would make folders nobody reads.
 */
export interface HelperFolders {
  /** `shared/`, every agent's; `private/<agent>`, each one's own. */
  workspace: string;
  /** The daemon's folders whose `<agent>` folder that agent's commands read: its pack, its jobs' logs, its attachments, its tools' long output. */
  reads: string[];
  /** Read by the agents granted `nr-creds`. */
  credentials: string;
}

/** How an agent's commands reach their own user, as boot found it. */
export type AgentUsers =
  /** Through the root helper's socket: the daemon runs sandboxed, as its service user. */
  | { through: "socket"; binary: string; socket: string; folders: HelperFolders }
  /** The helper's rules in the client's own process: the daemon is root (a Box), with nothing to ask. */
  | { through: "local"; binary: string; folders: HelperFolders };

/** `[security.exec] landlock` — `landlock.rs` in the helper. */
export type LandlockMode = "off" | "auto" | "require";

export interface ClientOptions {
  /** Where the command starts; the client's own working directory when absent. */
  cwd?: string;
  /** Where the client writes the command's pid once it runs — the daemon reads the command's activity by it. */
  pidFile?: string;
  landlock: LandlockMode;
  /** Folders beyond its own the agent's commands write — its declared roots. */
  writable: readonly string[];
}

function where(users: AgentUsers): string[] {
  if (users.through === "socket") return ["--socket", users.socket];
  const { workspace, reads, credentials } = users.folders;
  return ["--local", "--workspace", workspace, ...reads.flatMap((dir) => ["--reads", dir]), "--credentials", credentials, "--service-user", "root"];
}

/** The client's command line, in front of an agent's command. */
export function clientPrefix(users: AgentUsers, agent: string, o: ClientOptions): string[] {
  return [
    users.binary,
    "exec",
    ...where(users),
    "--agent",
    agent,
    ...(o.cwd ? ["--cwd", o.cwd] : []),
    ...(o.pidFile ? ["--pid-file", o.pidFile] : []),
    "--landlock",
    o.landlock,
    ...o.writable.flatMap((dir) => ["--writable", dir]),
    "--",
  ];
}

/** The command that writes its stdin to `path` as `agent` — whole, or not at all (`put.rs`). */
export function putCommand(users: AgentUsers, agent: string, path: string, o: Pick<ClientOptions, "landlock" | "writable">): string[] {
  return [...clientPrefix(users, agent, { cwd: "/", ...o }), users.binary, "put", "--to", path];
}

/**
 * The command that writes its stdin into a new file in a tree (`put_under.rs`): as `agent`, through the helper, or as
 * the daemon's own user where `agent` is null, which runs the helper's `put` itself and is never root's.
 */
export function putUnderCommand(users: AgentUsers, agent: string | null, args: readonly string[], o: Pick<ClientOptions, "landlock" | "writable">): string[] {
  return [...(agent ? clientPrefix(users, agent, { cwd: "/", ...o }) : []), users.binary, "put", ...args];
}

/** The command that reads files in a tree as `agent`, through the helper, no link followed (`get_under.rs`). */
export function getUnderCommand(users: AgentUsers, agent: string, args: readonly string[], o: Pick<ClientOptions, "landlock" | "writable">): string[] {
  return [...clientPrefix(users, agent, { cwd: "/", ...o }), users.binary, "get", ...args];
}

/**
 * The command that brings an agent's user to `groups` (`op: groups`): `nr-creds` where it is named, and the machine's
 * groups named beside it. The helper takes back what an earlier list held and this one does not, and leaves every
 * group no list ever named.
 */
export function groupsCommand(users: AgentUsers, agent: string, groups: readonly string[]): string[] {
  return [users.binary, "groups", ...where(users), "--agent", agent, ...groups.flatMap((group) => ["--group", group])];
}

/**
 * What `groups` answered. `old`: a helper of an earlier release, which hands out `nr-creds` alone and refuses a list
 * that names any other group whole. `refused`: a group it does not give, said, with the rest of the list done.
 */
export function groupsOf(answer: HelperAnswer): { how: "set" } | { how: "old" } | { how: "refused"; why: string } {
  if (answer.exitCode === 0) return { how: "set" };
  if (/is not a group this helper hands out/.test(answer.stderr)) return { how: "old" };
  return refusalOf(answer);
}

/**
 * The command that says the daemon makes the agent, again or anew (`op: made`): what an earlier removal of an agent of
 * that id left refusing every start as it is let go. Prints `made`.
 */
export function madeCommand(users: AgentUsers, agent: string): string[] {
  return [users.binary, "made", ...where(users), "--agent", agent];
}

/** What `made` answered: let go, or a helper of an earlier release that keeps no removal to let go of. */
export function madeOf(answer: HelperAnswer): { how: "made" } | { how: "old" } | { how: "refused"; why: string } {
  if (answer.exitCode === 0 && answer.stdout.trim() === "made") return { how: "made" };
  return refusalOf(answer);
}

/** The command that removes a deleted agent's user (`op: remove`): prints `absent` or `removed left=<n>`. */
export function removeCommand(users: AgentUsers, agent: string): string[] {
  return [users.binary, "remove", ...where(users), "--agent", agent];
}

/** The command that gives the agent a person's folder (`op: grant`, `folders.rs`), to read and write or to read. */
export function grantCommand(users: AgentUsers, agent: string, path: string, readOnly: boolean): string[] {
  return [users.binary, "grant", ...where(users), "--agent", agent, ...(readOnly ? ["--read-only"] : []), "--", path];
}

/**
 * Where a folder to take back is now, where it is not where it was given and the helper did not find it: where the
 * person says it is (`at`, taken back there only if it is that folder), `gone`, deleted, or on a drive gone for good
 * (`driveGone`: one that died or was wiped, let go while it is not connected).
 */
export type FolderNow = { at: string } | { gone: true } | { driveGone: true };

/** The command that takes a folder given back (`op: revoke`), wherever it is now (`folders.rs`). */
export function revokeCommand(users: AgentUsers, agent: string, path: string, now?: FolderNow): string[] {
  const said = !now ? [] : "at" in now ? ["--now-at", now.at] : "driveGone" in now ? ["--drive-gone"] : ["--gone"];
  return [users.binary, "revoke", ...where(users), "--agent", agent, ...said, "--", path];
}

/** The command that lists the agent's grants as the helper keeps them (`op: list`). */
export function listCommand(users: AgentUsers, agent: string): string[] {
  return [users.binary, "list", ...where(users), "--agent", agent];
}

/** The command that names the folder to ask for, for a path the agent was refused at (`op: look`). It changes nothing. */
export function lookCommand(users: AgentUsers, agent: string, path: string): string[] {
  return [users.binary, "look", ...where(users), "--agent", agent, "--", path];
}

/**
 * The command that asks the helper about what root installed (`op: root`, `rootset.rs`): `check` says what the install
 * carries against what is installed and changes nothing; `install` brings what is behind to it, from files the
 * release signed. It says no more than which of the two: where the install is and what goes where are the helper's own
 * to know. Only through the socket: a daemon that is root brings its own helper and unit up to date.
 */
export function rootCommand(users: AgentUsers, mode: "check" | "install"): string[] {
  return [users.binary, "root", ...where(users), "--", mode];
}

/**
 * What `check` answered. `current`, `behind` (with each place that is), or `newer`: what is installed is from a later
 * release than this one carries, the daemon a rollback put back, and serves it. `none`: this build carries no signed
 * list, a build of one's own. `refused`: nothing of the carried set would be installed, with why. `old`: a helper from
 * before it could do this.
 */
export type RootCheck =
  | { how: "current" | "behind" | "newer"; carried: string; installed: string | null; behind: string[]; unknown: string[] }
  | { how: "none" }
  | { how: "old" }
  | { how: "refused"; why: string };

/** The lines of the helper's answer that start with `word`, each without it. */
function linesOf(stdout: string, word: string): string[] {
  return stdout
    .split("\n")
    .filter((line) => line.startsWith(`${word} `))
    .map((line) => line.slice(word.length + 1));
}

export function rootCheckOf(answer: HelperAnswer): RootCheck {
  if (answer.exitCode !== 0) return refusalOf(answer);
  const state = linesOf(answer.stdout, "state")[0];
  if (state === "none") return { how: "none" };
  if (state === "refused") return { how: "refused", why: linesOf(answer.stdout, "why")[0] ?? "the helper did not say why" };
  if (state !== "current" && state !== "behind" && state !== "newer") return { how: "refused", why: answer.stdout.trim() || "the helper answered nothing it should" };
  const release = /^carried=(\S+) installed=(\S+)$/.exec(linesOf(answer.stdout, "release")[0] ?? "");
  return { how: state, carried: release?.[1] ?? "", installed: release && release[2] !== "unknown" ? release[2]! : null, behind: linesOf(answer.stdout, "behind"), unknown: linesOf(answer.stdout, "unknown") };
}

/**
 * What `install` did: each place it put a file, whether systemd took the units up, and what of the set it does not
 * install itself (a later helper's, asked again once this one is replaced). Or why nothing was installed.
 */
export type RootInstall = { how: "installed"; installed: string[]; reloaded: boolean; restarted: string[]; unknown: string[] } | { how: "old" } | { how: "refused"; why: string };

export function rootInstallOf(answer: HelperAnswer): RootInstall {
  if (answer.exitCode !== 0 || linesOf(answer.stdout, "state")[0] !== "current") return refusalOf(answer);
  const words = answer.stdout.split("\n");
  return { how: "installed", installed: [...linesOf(answer.stdout, "installed"), ...linesOf(answer.stdout, "removed")], reloaded: !words.includes("not-reloaded"), restarted: linesOf(answer.stdout, "restarted"), unknown: linesOf(answer.stdout, "unknown") };
}

/** What the helper said, as a command's run reads it. */
interface HelperAnswer {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/** A refusal's sentence, or `old` where this helper does not know the operation: an earlier release installed it. */
function refusalOf(answer: HelperAnswer): { how: "old" } | { how: "refused"; why: string } {
  const why = answer.stderr.trim().replace(/^nouride-run:\s*/, "");
  if (/no such operation/.test(why) || answer.exitCode === 2) return { how: "old" };
  return { how: "refused", why: why || answer.stdout.trim() || `exit ${answer.exitCode}` };
}

/**
 * What the helper's folder operations print: a line of words (`given changed=3 left=0`), and a `key=value` a line,
 * its value whole, since a path may hold a space.
 */
function fieldsOf(stdout: string): { first: string; fields: Map<string, string[]> } {
  const fields = new Map<string, string[]>();
  const put = (pair: string) => {
    const at = pair.indexOf("=");
    if (at > 0) fields.set(pair.slice(0, at), [...(fields.get(pair.slice(0, at)) ?? []), pair.slice(at + 1)]);
  };
  let first = "";
  for (const line of stdout.split("\n").filter(Boolean)) {
    if (/^[a-z]+=/.test(line)) {
      put(line);
      continue;
    }
    const [word = "", ...pairs] = line.split(" ");
    first ||= word;
    pairs.forEach(put);
  }
  return { first, fields };
}

/**
 * What `grant` did: given, or given and opened for the daemon, which then restarts once to write there (`opens`). The
 * folder as it resolved, how many entries changed and were left, and the agent's grants this one now holds.
 */
export type FolderGrant =
  | { how: "given" | "opens"; folder: string; changed: number; left: number; replaced: string[] }
  | { how: "old" }
  | { how: "unknown" }
  | { how: "refused"; why: string };

/**
 * `unknown`: the command was stopped before it answered (its time ran out). The helper may have gone on and given it,
 * so it is not read as refused: the helper's own list says (`listOf`).
 */
export function grantOf(answer: HelperAnswer): FolderGrant {
  if (answer.exitCode === null) return { how: "unknown" };
  const { first, fields } = fieldsOf(answer.stdout);
  const folder = fields.get("folder")?.[0];
  if (answer.exitCode === 0 && (first === "given" || first === "opens") && folder) {
    const count = (key: string) => Number(fields.get(key)?.[0] ?? 0);
    return { how: first, folder, changed: count("changed"), left: count("left"), replaced: fields.get("replaced") ?? [] };
  }
  return refusalOf(answer);
}

/**
 * What `revoke` did: taken back, or nothing this helper had given there. `stuck`: what the agent made there that could
 * not be handed over, for which the helper keeps the grant, to be asked again. `at`: where the folder was found, moved
 * since it was given. `moved`: not where it was given and not found, nothing changed, the grant kept for the person to
 * say where it is (`FolderNow`). `offline`: not found, and no filesystem mounted now is the one it was on: a drive not
 * connected, the grant kept, never let go as gone.
 */
export type FolderRevoke = { how: "revoked"; stuck: number; at?: string } | { how: "absent" } | { how: "moved" } | { how: "offline" } | { how: "old" } | { how: "refused"; why: string };

export function revokeOf(answer: HelperAnswer): FolderRevoke {
  const { first, fields } = fieldsOf(answer.stdout);
  const at = fields.get("at")?.[0];
  if (answer.exitCode === 0 && first === "revoked") return { how: "revoked", stuck: Number(fields.get("stuck")?.[0] ?? 0), ...(at ? { at } : {}) };
  if (answer.exitCode === 0 && first === "absent") return { how: "absent" };
  if (answer.exitCode === 0 && first === "moved") return { how: "moved" };
  if (answer.exitCode === 0 && first === "offline") return { how: "offline" };
  return refusalOf(answer);
}

/**
 * A grant as the helper keeps it: `stuck`, what its last take-back could not hand over (0: nothing); `moved`, its folder
 * is no longer where it was given; `offline`, nor is the drive it was on connected.
 */
interface HeldFolder {
  path: string;
  access: "r" | "rw";
  stuck: number;
  moved: boolean;
  offline: boolean;
}

/** The agent's grants as the helper keeps them, or `old` where this helper does not know the operation. */
export type FolderList = { how: "list"; given: HeldFolder[] } | { how: "old" } | { how: "refused"; why: string };

export function listOf(answer: HelperAnswer): FolderList {
  if (answer.exitCode !== 0) return refusalOf(answer);
  const given = answer.stdout
    .split("\n")
    .filter((line) => line.startsWith("given\t"))
    .map((line) => line.split("\t"))
    .filter((parts) => (parts.length === 3 || parts.length === 4) && (parts[1] === "r" || parts[1] === "rw"))
    .map(([, access, path, state]) => ({ path: path!, access: access as "r" | "rw", stuck: Number(/^stuck=(\d+)$/.exec(state ?? "")?.[1] ?? 0), moved: state === "moved", offline: state === "offline" }));
  return { how: "list", given };
}

/** What `look` found: the folder to ask for, and what the agent has of it already (null: nothing). */
export type FolderLook = { how: "folder"; folder: string; has: "r" | "rw" | null } | { how: "old" } | { how: "refused"; why: string };

export function lookOf(answer: HelperAnswer): FolderLook {
  const { fields } = fieldsOf(answer.stdout);
  const folder = fields.get("folder")?.[0];
  const has = fields.get("has")?.[0];
  if (answer.exitCode === 0 && folder) return { how: "folder", folder, has: has === "r" || has === "rw" ? has : null };
  return refusalOf(answer);
}

/**
 * What the helper answered to `remove`. `removed`: the user is gone; `absent`: it never had one. `old`: this helper
 * does not know the operation, so it was installed by an earlier release and the user is left; `refused`: it would
 * not, with why.
 */
export type AccountRemoval = { how: "removed"; left: number } | { how: "absent" } | { how: "old" } | { how: "refused"; why: string };

/** The helper's answer read: its exit, what it printed, and what it said on a refusal. */
export function removalOf(answer: { exitCode: number | null; stdout: string; stderr: string }): AccountRemoval {
  const said = answer.stdout.trim();
  if (answer.exitCode === 0 && said === "absent") return { how: "absent" };
  const removed = /^removed left=(\d+)$/.exec(said);
  if (answer.exitCode === 0 && removed) return { how: "removed", left: Number(removed[1]) };
  const why = answer.stderr.trim().replace(/^nouride-run:\s*/, "");
  // An earlier release's helper says the operation by name; its client, older still, prints its usage and exits 2.
  if (/no such operation/.test(why) || answer.exitCode === 2) return { how: "old" };
  return { how: "refused", why: why || said || `exit ${answer.exitCode}` };
}

export interface HelperInfo {
  version: string;
  protocol: string;
  /** Its protocol level; 1 for a helper from before it said one. */
  level: number;
  folders: HelperFolders;
  /** `abi <n>`, or `none — <why>`: the kernel's Landlock, for boot and `doctor` to say. */
  landlock: string;
}

/** `info`'s answer, `key=value` a line; null for anything else. */
function parseInfo(text: string): HelperInfo | null {
  const fields = new Map(
    text
      .split("\n")
      .map((line) => line.match(/^([a-z]+)=(.*)$/))
      .filter((match) => match !== null)
      .map((match) => [match[1]!, match[2]!] as const),
  );
  const version = fields.get("version");
  const protocol = fields.get("protocol");
  const workspace = fields.get("workspace");
  if (!version || !protocol || !workspace) return null;
  const reads = fields.get("reads") ?? "";
  const level = Number(fields.get("level"));
  return {
    version,
    protocol,
    level: Number.isInteger(level) && level > 0 ? level : 1,
    folders: { workspace, reads: reads ? reads.split(":") : [], credentials: fields.get("credentials") ?? "" },
    landlock: fields.get("landlock") ?? "",
  };
}

export interface AgentUsersFinding {
  users: AgentUsers | null;
  /** Said at boot and by `doctor`: why commands run as their agents, or why they do not. */
  reason: string;
  /** The helper's own version, where it answered. */
  version?: string;
  /** The protocol level the helper serves, where it answered (`PROTOCOL_LEVEL` is what this daemon asks for). */
  level?: number;
  /** The kernel's Landlock as the helper found it, where it answered. */
  landlock?: string;
}

/** What boot can read without asking anything, and the one question it asks: the helper's `info`. */
export interface AgentUsersFacts {
  platform: string;
  inContainer: boolean;
  root: boolean;
  /** The folders this config names, absolute — the helper must serve the same ones. */
  folders: HelperFolders;
  binaryPresent: boolean;
  socketPresent: boolean;
  info: () => Promise<{ exitCode: number | null; stdout: string; stderr: string }>;
}

const BESIDE = "agents' commands run as the daemon's user";
const AGAIN = "run install.sh again";

/** The first folder the helper serves differently from the config, said; null when they agree. */
function folderMismatch(served: HelperFolders, named: HelperFolders): string | null {
  if (served.workspace !== named.workspace) return `the workspace ${served.workspace}, and this config names ${named.workspace}`;
  if (served.reads.join(":") !== named.reads.join(":")) return `the folders ${served.reads.join(", ") || "(none)"}, and this config names ${named.reads.join(", ")}`;
  if (served.credentials !== named.credentials) return `the credentials directory ${served.credentials || "(none)"}, and this config names ${named.credentials}`;
  return null;
}

export async function findAgentUsers(facts: AgentUsersFacts): Promise<AgentUsersFinding> {
  if (facts.platform !== "linux") return { users: null, reason: `not Linux, so ${BESIDE}` };
  if (facts.inContainer) return { users: null, reason: `in a container: the container is the boundary, and ${BESIDE}` };
  if (!facts.binaryPresent) return { users: null, reason: `${HELPER_BINARY} is not installed: ${AGAIN}; until then ${BESIDE}` };
  if (facts.root) {
    return {
      users: { through: "local", binary: HELPER_BINARY, folders: facts.folders },
      reason: "the daemon is root: each agent's commands run as its own user, by the helper's rules, in-process",
    };
  }
  if (!facts.socketPresent) return { users: null, reason: `${HELPER_SOCKET} is not there: nouride-run.socket is not running (${AGAIN}); ${BESIDE}` };
  const answer = await facts.info();
  const info = answer.exitCode === 0 ? parseInfo(answer.stdout) : null;
  if (!info) return { users: null, reason: `the helper did not answer as one should (${answer.stderr.trim() || `exit ${answer.exitCode}`}); ${BESIDE}` };
  const found = { version: info.version, level: info.level, landlock: info.landlock };
  if (info.protocol !== WIRE) {
    return { users: null, ...found, reason: `the helper speaks protocol ${info.protocol} and this daemon ${WIRE}: ${AGAIN}; ${BESIDE}` };
  }
  const mismatch = folderMismatch(info.folders, facts.folders);
  if (mismatch) return { users: null, ...found, reason: `the helper serves ${mismatch}: ${AGAIN} after changing them; ${BESIDE}` };
  return {
    users: { through: "socket", binary: HELPER_BINARY, socket: HELPER_SOCKET, folders: facts.folders },
    ...found,
    reason: "each agent's commands run as its own user (nr-<agent>)",
  };
}
