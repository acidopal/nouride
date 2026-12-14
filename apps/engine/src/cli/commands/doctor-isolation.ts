/**
 * What `doctor` says about each agent's commands running as its own user (0.8.0): whether they do and why, the
 * kernel's Landlock, each agent's user and whether it reads the credentials directory, and a declared root an agent's
 * user cannot reach — with the one command, the operator's to run, that grants it (the isolation RFC's §8).
 */

import { rootCheckOf, type AgentUsersFinding, type LandlockMode } from "@nouride/isolation";
import { canHaveOwnUser } from "@/boot/agent-users.ts";
import type { Check } from "@/cli/commands/doctor-checks.ts";
import { HELPER_BEHIND_HINT, helperBehind, helperBehindSentence } from "@/service/helper-drift.ts";
import { askHelper, rootSetSeen, updatePending } from "@/service/root-set.ts";

/**
 * What root installed against the release this install carries, asked of the helper as boot asks it, and nothing
 * installed from here: a start of Nouride is what brings it up. And a helper that serves less than this Nouride asks
 * with nothing it would bring up (a build of one's own over an older install), said with both levels. `judged`: whether
 * the helper compared root's parts itself, so nothing else has to (`doctor-root.ts`).
 */
export async function rootSetChecks(finding: AgentUsersFinding, installDir: string, ask: typeof askHelper = askHelper): Promise<{ checks: Check[]; judged: boolean }> {
  const users = finding.users;
  if (users?.through !== "socket") return { checks: [], judged: false };
  const answer = await ask(users, "check").catch((err: unknown) => ({ exitCode: 1, stdout: "", stderr: String(err) }));
  const check = rootCheckOf(answer);
  const seen = rootSetSeen(check, updatePending(installDir));
  // The helper held each part to this release's set itself: its word is the one on the unit and the launcher too.
  const judged = check.how === "current" || check.how === "behind" || check.how === "newer";
  const behind = helperBehind(finding.level);
  if (behind && (!seen || seen.level === "ok")) return { checks: [{ level: "bad", message: helperBehindSentence(behind), hint: HELPER_BEHIND_HINT }], judged };
  return { checks: seen ? [seen] : [], judged };
}

/**
 * Where agents' commands run, and Landlock: answered with the daemon down. `running` is how the daemon that is up runs
 * them (`/health`'s `agentUsers`): one running them through a socket that is not there now is one whose every agent's
 * command fails — not a host without the helper.
 */
export function agentUsersChecks(finding: AgentUsersFinding, o: { expected: boolean; landlock: LandlockMode; running?: "socket" | "local" | null; hardlinks?: boolean | null }): Check[] {
  if (!finding.users && o.running === "socket") {
    return [
      {
        level: "bad",
        message: `agents' commands: the daemon runs them through nouride-run.socket, and it is not answering: every agent's command fails (${finding.reason.split(";")[0]})`,
        hint: "sudo systemctl start nouride-run.socket (and `journalctl -u nouride-run.socket` says why it stopped).",
      },
    ];
  }
  if (!finding.users) {
    // Expected on a Linux host outside a container: the helper is how agents are kept apart there.
    return [
      o.expected
        ? { level: "warn", message: `agents' commands: as the daemon's own user (${finding.reason})`, hint: "Each agent reaches every other's folder and the daemon's files. install.sh installs the helper and its socket." }
        : { level: "ok", message: `agents' commands: as the daemon's own user (${finding.reason})` },
    ];
  }
  const through = finding.users.through === "socket" ? "nouride-run.socket" : "the helper's rules in-process (the daemon is root)";
  const out: Check[] = [{ level: "ok", message: `agents' commands: each as its own user (nr-<agent>), through ${through}${finding.version ? `, helper ${finding.version}` : ""}` }];
  const kernel = finding.landlock ?? "";
  const lacking = kernel.replace(/^none — /, ""); // em-dash-ok: the nouride-run helper writes this prefix before why a kernel has no Landlock (serve.rs), and installed helpers keep writing it
  if (o.landlock === "off") out.push({ level: "ok", message: "landlock: off ([security.exec] landlock)" });
  else if (kernel.startsWith("none") && o.landlock === "require") {
    out.push({ level: "bad", message: `landlock: required, and this kernel's is ${lacking}, so no agent's command runs`, hint: 'Turn it on in the kernel, or set [security.exec] landlock = "auto".' });
  } else if (kernel.startsWith("none")) out.push({ level: "ok", message: `landlock: ${o.landlock}, and this kernel's is ${lacking}; each agent's own user is the wall` });
  else if (kernel) out.push({ level: "ok", message: `landlock: ${o.landlock}, this kernel's ${kernel}` });
  // A file an agent cannot read, linked into a folder of its own with a hard link, reads as one of its own files: the
  // kernel refuses such a link only with `fs.protected_hardlinks` on (Debian's default, and most systems').
  if (o.hardlinks === false) {
    out.push({ level: "bad", message: "fs.protected_hardlinks is 0: an agent can link a file it cannot read into its own folder and read it through Nouride's file tools", hint: "sudo sysctl -w fs.protected_hardlinks=1, and set it in /etc/sysctl.d/ to keep it." });
  }
  return out;
}

/** Who is in which group and which users there are, as `/etc/passwd` and `/etc/group` say. */
export interface Accounts {
  users: ReadonlySet<string>;
  members: ReadonlyMap<string, ReadonlySet<string>>;
}

export function readAccounts(passwd: string, group: string): Accounts {
  const users = new Set(passwd.split("\n").map((line) => line.split(":")[0]!).filter(Boolean));
  const members = new Map<string, Set<string>>();
  for (const line of group.split("\n")) {
    const [name, , , list] = line.split(":");
    if (name) members.set(name, new Set((list ?? "").split(",").filter(Boolean)));
  }
  return { users, members };
}

/** Each agent's own user, and whether it reads the credentials directory. */
export function agentUserChecks(agents: readonly { id: string }[], accounts: Accounts): Check[] {
  return agents.map((agent): Check => {
    const user = `nr-${agent.id}`;
    if (!canHaveOwnUser(agent.id)) {
      return { level: "bad", message: `${agent.id}: cannot have a user of its own, so its commands are refused`, hint: `Rename agents/${agent.id}: lowercase letters, digits and dashes, at most 29.` };
    }
    if (!accounts.users.has(user)) return { level: "warn", message: `${agent.id}: no user ${user} yet`, hint: "It is made when the daemon starts, and at the agent's first command." };
    const creds = accounts.members.get("nr-creds")?.has(user) === true;
    return { level: "ok", message: `${agent.id}: runs as ${user}, ${creds ? "reads" : "does not read"} the credentials directory` };
  });
}

/**
 * Whether a command really runs as the agent, tried — in the folder its commands start in, with its Landlock and roots.
 * The accounts say the user is there, not that it works: a helper short of a capability failed every command with
 * exit 126 while every line above read green.
 */
export function commandProbeCheck(agent: string, out: { exitCode: number | null; stdout: string; stderr: string } | null): Check | null {
  if (out?.exitCode === 0 && out.stdout.trim() === `nr-${agent}`) return null;
  const why = out ? out.stderr.trim().split("\n").at(-1) || `exit ${out.exitCode}` : "the helper did not answer";
  return { level: "bad", message: `${agent}: a command does not run as nr-${agent}: ${why}`, hint: "Every command of its fails the same way. `journalctl -t nouride-run` has the helper's side." };
}

/** A folder of an agent's its user cannot enter and read (and write, unless it only reads it), and the one way in. */
export function rootReachCheck(agent: string, root: string, reachable: boolean, readOnly = false): Check | null {
  if (reachable) return null;
  const user = `nr-${agent}`;
  return {
    level: "warn",
    message: `${agent}: ${user} cannot ${readOnly ? "read" : "write"} its folder ${root}, so its commands and its file tools are refused there`,
    hint: `Agents → ${agent} → Folders → Fix, or \`nouride agent folder add ${agent} ${root}${readOnly ? " --read-only" : ""}\`.`,
  };
}
