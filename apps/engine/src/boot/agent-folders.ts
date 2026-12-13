/**
 * How this install lets an agent into a person's folder (`setup/folders.ts`), from what boot found: the root helper,
 * where each agent is its own user; otherwise said by where Nouride runs, a Mac, a container, or a machine where the
 * agents share Nouride's own user. The helper's answers are read by `@nouride/isolation`.
 */

import { clientPrefix, grantCommand, grantOf, listCommand, listOf, lookCommand, lookOf, revokeCommand, revokeOf, type AgentUsers, type AgentUsersFinding } from "@nouride/isolation";
import { dirname, expandHome, fileExists, passwdHome, runCommand, userNameOf } from "@nouride/runtime";
import type { AgentRegistry } from "@nouride/persona";
import type { GlobalConfig } from "@nouride/shared";
import type { DaemonContext } from "@/commons/context.ts";
import type { FileService } from "@/modules/setup/files.ts";
import { Folders, type FolderAccess, type FolderFollowUp, type FolderHelper, type FolderHost } from "@/modules/setup/folders.ts";
import { createFolderAsks, type FolderAsks } from "@/modules/tools/folder-ask.ts";
import type { SqliteApprovalGate } from "@/modules/tools/approvals.store.ts";
import type { DaemonRestart } from "@/modules/update/restart.ts";

/** A grant walks the folder's whole tree, as root, which on a large one takes a while. */
const GRANT_TIMEOUT_MS = 15 * 60_000;
const SANDBOX = { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: 30_000, maxOutputBytes: 64 * 1024 };
const LOOK_TIMEOUT_MS = 3_000;

/** Read and search, and write where it is to be written, as the agent's own user (`$2` is `write` or `read`). */
const REACHES = 'test -d "$1" && test -r "$1" && test -x "$1" && { [ "$2" != write ] || test -w "$1"; }';

/**
 * The helper's `look`, asked before a tool's gate as a command run beside everything else, never holding it up: `look`
 * reads a few folders' entries, and a folder that does not answer in `timeoutMs` (a mount that hangs) is no folder to
 * ask for. Run to its end in the gate, it held every conversation for as long as it waited.
 */
export function helperLook(users: AgentUsers, timeoutMs = LOOK_TIMEOUT_MS): FolderHelper["look"] {
  return async (agentId, path) => {
    const answer = await runCommand(lookCommand(users, agentId, path), { ...SANDBOX, timeoutMs });
    if (answer.exitCode !== null) return lookOf(answer);
    return { how: "refused", why: `Looking for the folder ${path} is in took more than ${timeoutMs / 1000} seconds, so it is not asked for: a drive there may not be answering.` };
  };
}

async function folderHost(finding: AgentUsersFinding): Promise<FolderHost> {
  const users = finding.users;
  if (users) {
    const helper: FolderHelper = {
      grant: async (agentId, path, readOnly) => grantOf(await runCommand(grantCommand(users, agentId, path, readOnly), { ...SANDBOX, timeoutMs: GRANT_TIMEOUT_MS })),
      revoke: async (agentId, path, now) => revokeOf(await runCommand(revokeCommand(users, agentId, path, now), { ...SANDBOX, timeoutMs: GRANT_TIMEOUT_MS })),
      list: async (agentId) => {
        const listed = listOf(await runCommand(listCommand(users, agentId), SANDBOX));
        return listed.how === "list" ? listed.given.map((held) => ({ ...held, access: held.access === "rw" ? ("write" as const) : ("read" as const) })) : null;
      },
      look: helperLook(users),
      reaches: async (agentId: string, path: string, access: FolderAccess) => {
        const prefix = clientPrefix(users, agentId, { cwd: "/", landlock: "off", writable: [] });
        return (await runCommand([...prefix, "sh", "-c", REACHES, "sh", path, access], SANDBOX)).exitCode === 0;
      },
    };
    return { kind: "users", helper };
  }
  const user = userNameOf(process.getuid?.() ?? -1) ?? "this account";
  if (process.platform === "darwin") return { kind: "mac", user };
  const inContainer = (await fileExists("/.dockerenv")) || (await fileExists("/run/.containerenv"));
  return { kind: inContainer ? "container" : "shared", user };
}

/**
 * The folders an agent works in beside its own, from its Folders card, the CLI and its own ask; and the ask itself,
 * from `folder` and from its file tools refused at a folder outside its own, a no standing in the conversation it was
 * said in. A folder opened for Nouride's own service waits for one restart: the pipeline's, read when it is asked for.
 */
export async function buildFolders(input: {
  registry: AgentRegistry;
  files: FileService;
  config: GlobalConfig;
  finding: AgentUsersFinding;
  approvals: Pick<SqliteApprovalGate, "deniedReasons" | "get">;
  ctx: Pick<DaemonContext, "restartSeconds">;
  pipeline: () => { restart?: Pick<DaemonRestart, "request"> };
}): Promise<{ folders: Folders; folderAsks: FolderAsks }> {
  const host = await folderHost(input.finding);
  const folders = new Folders({
    registry: input.registry,
    files: input.files,
    host,
    places: { nouride: dirname(input.config.daemon.dataDir), workspaceDir: input.config.daemon.workspaceDir, ...ownHomeOf(host.kind) },
    restart: ({ by, agentId, folder, followUp }) => restartToOpen(input.pipeline(), { by, agentId, folder, ...(followUp ? { followUp } : {}) }),
    restartSeconds: () => input.ctx.restartSeconds ?? null,
  });
  const folderAsks = createFolderAsks({
    folders,
    denied: (gatewayId, chatId, since) => input.approvals.deniedReasons(gatewayId, chatId, "folder", since),
    approval: (id) => input.approvals.get(id),
  });
  return { folders, folderAsks };
}

/**
 * The home of the account Nouride runs as, from the user database: not HOME, which its unit points at its own folder.
 * A Mac keeps people out of /etc/passwd, and its daemon runs with the person's own HOME.
 */
function ownHomeOf(kind: FolderHost["kind"]): { ownHome?: string } {
  const home = kind === "mac" ? expandHome("~") : passwdHome();
  return home ? { ownHome: home } : {};
}

/**
 * The one restart that opens a folder for Nouride's own service, asked of the daemon's, which waits for nothing to be
 * running. Where an agent asked from a chat, a turn there once it is back says the folder is open and to go on.
 */
function restartToOpen(
  pipeline: { restart?: Pick<DaemonRestart, "request"> },
  ask: { by: string; agentId: string; folder: string; followUp?: FolderFollowUp },
): { ok: boolean; note: string } {
  if (!pipeline.restart) return { ok: false, note: "the daemon is still starting" };
  const message = `Nouride restarted to open ${ask.folder} for writing. Go on with what you were doing there.`;
  const outcome = pipeline.restart.request({
    by: ask.by,
    ...(ask.followUp ? { followUp: { kind: "turn" as const, agentId: ask.agentId, gatewayId: ask.followUp.gatewayId, chatId: ask.followUp.chatId, message } } : {}),
  });
  return outcome.ok ? { ok: true, note: outcome.note } : { ok: false, note: outcome.note ?? outcome.error };
}
