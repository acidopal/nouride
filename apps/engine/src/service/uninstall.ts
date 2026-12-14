/**
 * What `nouride service uninstall` prints: every part of an install that is root's, as the commands root runs to
 * remove it, in the order that is safe.
 *
 * It named the daemon's unit and nothing else. An install also leaves the root helper with its two units and its
 * state, the package service with its own, the launcher on PATH, root's values file and the secret store's key, two
 * groups, a user for each agent and the service account: a person who followed the three lines printed had a machine
 * with all of that still on it, and nothing that said so.
 *
 * Two parts, because they are two decisions. The program holds nothing of a person's and is removed first: stopped
 * before its units go, units before the programs they start. What it knew (the install directory, the key its secrets
 * are sealed with, the helper's record of folders given) and the accounts that own those files are named after it, and
 * removed only by someone who means to lose them: the directory before the accounts, so no file is left to a number
 * with no name.
 *
 * Read from the machine, never assumed: a part that is not there is not printed, and the account the daemon ran as is
 * removed only where nobody signs in to it. Nothing here runs a command.
 */

import { dirExists, fileExistsSync, readTextFileIfExists } from "@nouride/runtime";
import { FACTS_FILE } from "@nouride/isolation";
import { SYSTEM_KEY_FILE } from "@nouride/secrets";
import { PROCD_SCRIPT } from "@/service/procd.ts";

const UNITS = "/etc/systemd/system";
const UNIT = `${UNITS}/nouride.service`;
const DROP_INS = `${UNITS}/nouride.service.d`;
const HELPER_SOCKET = `${UNITS}/nouride-run.socket`;
const HELPER_SERVICE = `${UNITS}/nouride-run@.service`;
const HELPER_LIB = "/usr/local/lib/nouride-run";
const HELPER_STATE = "/var/lib/nouride-run";
const PKG_SOCKET = `${UNITS}/nouride-pkg.socket`;
const PKG_SERVICE = `${UNITS}/nouride-pkg@.service`;
const PKG_LIB = "/usr/local/lib/nouride-pkg";
const PKG_LINK = "/usr/local/sbin/nouride-pkg";
const LAUNCHER = "/usr/local/bin/nouride";
const ETC = "/etc/nouride";
/** The groups install.sh makes for the helper: every agent's user is in the first, the second reads the credentials. */
const GROUPS = ["nr-agents", "nr-creds"] as const;
/** The comment the helper gives a user it made for an agent, and one it kept so the number is never given again. */
const AGENT_MARK = /^nouride (removed )?agent \S/;

/** What of an install is on this machine. */
export interface Installed {
  kind: "systemd" | "procd";
  /** Root's files and folders that are there, by path. */
  paths: ReadonlySet<string>;
  /** The install directory, as the unit or the init script names it. */
  directory: string | null;
  /** The account the daemon runs as, and whether it is a service's (no login): a person's own is never removed. */
  account: { name: string; service: boolean } | null;
  /** The users the helper made, one an agent and one a removed agent whose number is kept. */
  agentUsers: readonly string[];
  /** Which of the helper's groups exist. */
  groups: readonly string[];
}

export interface UninstallPlan {
  /** What a person does first, while Nouride still runs. */
  before: string | null;
  /** Root's commands that remove the program, in order. */
  program: string[];
  /** What is left after them, a line each. */
  kept: string[];
  /** Root's commands that remove what is left, for good, in order. */
  forGood: string[];
}

/** One line of a passwd or group file, by its fields. */
const rows = (text: string | null): string[][] => (text ?? "").split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split(":"));

/**
 * Read what an install left on this machine. `root` is where the machine's `/` is, for a test's own tree.
 *
 * Every path here is one anybody may look at: the command is run as the service account, by the launcher.
 */
export async function findInstalled(kind: Installed["kind"], root = ""): Promise<Installed> {
  const at = (path: string) => `${root}${path}`;
  // OpenWrt's install is the init script, the helper's copy and the launcher: no unit, no helper of its own, no packages.
  const known = kind === "procd" ? [PROCD_SCRIPT, HELPER_LIB, LAUNCHER] : [UNIT, DROP_INS, HELPER_SOCKET, HELPER_SERVICE, HELPER_LIB, HELPER_STATE, PKG_SOCKET, PKG_SERVICE, PKG_LIB, PKG_LINK, LAUNCHER, ETC, FACTS_FILE, SYSTEM_KEY_FILE];
  const paths = new Set(known.filter((path) => fileExistsSync(at(path))));

  // Who it runs as and where it lives, from the file that starts it: the same two values root's own file records.
  const starts = await readTextFileIfExists(at(kind === "procd" ? PROCD_SCRIPT : UNIT)).catch(() => null);
  const directory = (kind === "procd" ? /; cd (\S+) && exec /.exec(starts ?? "")?.[1] : /^WorkingDirectory=(.+)$/m.exec(starts ?? "")?.[1]?.trim()) ?? null;
  const user = kind === "procd" ? (starts === null ? null : "root") : (/^User=(.+)$/m.exec(starts ?? "")?.[1]?.trim() ?? null);

  const accounts = rows(await readTextFileIfExists(at("/etc/passwd")).catch(() => null));
  const own = accounts.find(([name]) => name === user);
  // install.sh makes it with no shell to sign in with (`useradd --system --shell /usr/sbin/nologin`). One a person
  // signs in to is theirs, named to the installer with `--user`, and root is nobody's to remove.
  const service = own !== undefined && own[2] !== "0" && /\/(nologin|false)$/.test(own[6] ?? "");
  return {
    kind,
    paths,
    directory: directory !== null && dirExists(at(directory)) ? directory : null,
    account: user === null ? null : { name: user, service },
    agentUsers: kind === "procd" ? [] : accounts.filter(([name, , uid, , comment]) => name?.startsWith("nr-") && uid !== "0" && AGENT_MARK.test(comment ?? "")).map(([name]) => name!),
    groups: rows(await readTextFileIfExists(at("/etc/group")).catch(() => null)).map(([name]) => name!).filter((name) => (GROUPS as readonly string[]).includes(name)),
  };
}

/** The commands and the words for what was found. On OpenWrt the person is root already, and there is no `sudo`. */
export function uninstallPlan(found: Installed): UninstallPlan {
  const has = (path: string) => found.paths.has(path);
  const sudo = found.kind === "procd" ? "" : "sudo ";
  const program: string[] = [];
  const add = (when: boolean, ...commands: string[]) => {
    if (when) program.push(...commands.map((command) => `${sudo}${command}`));
  };

  // Stopped first, the daemon before what serves it: a helper stopped under a running daemon fails its agents' commands.
  if (found.kind === "procd") add(has(PROCD_SCRIPT), `${PROCD_SCRIPT} stop`, `${PROCD_SCRIPT} disable`, `rm ${PROCD_SCRIPT}`);
  add(has(UNIT), "systemctl disable --now nouride");
  add(has(HELPER_SOCKET), "systemctl disable --now nouride-run.socket");
  add(has(HELPER_SERVICE), "systemctl stop 'nouride-run@*.service'");
  add(has(PKG_SOCKET), "systemctl disable --now nouride-pkg.socket");
  add(has(PKG_SERVICE), "systemctl stop 'nouride-pkg@*.service'");
  // Then their units, and systemd told once.
  const units = [UNIT, HELPER_SOCKET, HELPER_SERVICE, PKG_SOCKET, PKG_SERVICE].filter(has);
  add(units.length > 0, `rm ${units.join(" ")}`);
  add(has(DROP_INS), `rm -r ${DROP_INS}`);
  add(units.length > 0 || has(DROP_INS), "systemctl daemon-reload");
  // Then the programs those units started, and the values the units were written from.
  add(has(HELPER_LIB), `rm -r ${HELPER_LIB}`);
  add(has(PKG_LIB), `rm -r ${PKG_LIB}`);
  add(has(PKG_LINK), `rm ${PKG_LINK}`);
  add(has(LAUNCHER), `rm ${LAUNCHER}`);
  // Root's folder whole where it holds no key; where it does, only the values, and the key is the person's to decide.
  add(has(ETC) && !has(SYSTEM_KEY_FILE), `rm -r ${ETC}`);
  add(has(FACTS_FILE) && has(SYSTEM_KEY_FILE), `rm ${FACTS_FILE}`);

  const account = found.account?.service ? found.account.name : null;
  const kept: string[] = [];
  const forGood: string[] = [];
  const keep = (when: boolean, words: string, ...commands: string[]) => {
    if (!when) return;
    kept.push(words);
    forGood.push(...commands.map((command) => `${sudo}${command}`));
  };
  // The files before the accounts that own them: an account removed first leaves its files to a number with no name.
  keep(found.directory !== null, `${found.directory}: the conversations, the memory, the agents' folders and the config`, `rm -r ${found.directory}`);
  keep(has(SYSTEM_KEY_FILE), `${SYSTEM_KEY_FILE}: the secret store's key. Without it the secrets kept in the install cannot be read again`, `rm -r ${ETC}`);
  keep(has(HELPER_STATE), `${HELPER_STATE}: which folders the agents were let into, and the numbers their users were given`, `rm -r ${HELPER_STATE}`);
  keep(found.agentUsers.length > 0, `the agents' users: ${found.agentUsers.join(", ")}`, ...found.agentUsers.map((name) => `userdel ${name}`));
  keep(found.groups.length > 0, `the groups ${found.groups.join(" and ")}`, ...found.groups.map((name) => `groupdel ${name}`));
  // Its own group stays behind where a person was added to it, which install.sh does for whoever ran it.
  keep(account !== null, `the account ${account} the daemon ran as, and its group`, `userdel ${account}`, `sh -c 'getent group ${account} >/dev/null && groupdel ${account}'`);
  if (found.account && !found.account.service && found.account.name !== "root") kept.push(`the account ${found.account.name} is a person's own, and is left as it is`);

  const helper = has(HELPER_SOCKET) || has(HELPER_STATE) || found.agentUsers.length > 0;
  return {
    before: helper
      ? "First, while Nouride still runs, take back each folder given to an agent: `nouride agent folder list <id>`, then `nouride agent folder rm <id> <path>`. The rights its user was given on a folder of yours are taken away by Nouride, and stay on the folder once it is gone."
      : null,
    program,
    kept,
    forGood,
  };
}
