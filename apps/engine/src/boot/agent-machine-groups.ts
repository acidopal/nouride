/**
 * How this install gives an agent's user one of the machine's groups (`setup/machine-groups.ts`), from what boot
 * found: the root helper asked for the agent's groups with the list as it would be, where each agent is its own user;
 * nothing where the agents share Nouride's own. The helper's answer is read by `@nouride/isolation`.
 */

import { groupsCommand, groupsOf, type AgentUsersFinding } from "@nouride/isolation";
import { readTextFileSync, runCommand } from "@nouride/runtime";
import type { AgentRegistry } from "@nouride/persona";
import { groupsFor } from "@/boot/agent-users.ts";
import type { ExternalAgents } from "@/modules/external-agents/index.ts";
import type { FileService } from "@/modules/setup/files.ts";
import { MachineGroups } from "@/modules/setup/machine-groups.ts";

const SANDBOX = { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: 30_000, maxOutputBytes: 4096 };

/**
 * Whether the machine's own list of groups names `group`: the one file the helper's `gpasswd` changes. Null where it
 * cannot be read, and the helper is then what says so.
 */
export function machineHasGroup(group: string, groupFile = "/etc/group"): boolean | null {
  try {
    return readTextFileSync(groupFile).split("\n").some((line) => line.split(":")[0] === group);
  } catch {
    return null;
  }
}

export function buildMachineGroups(input: {
  registry: AgentRegistry;
  files: FileService;
  finding: AgentUsersFinding;
  externalAgents: Pick<ExternalAgents, "restartIdle">;
}): MachineGroups {
  const users = input.finding.users;
  return new MachineGroups({
    registry: input.registry,
    files: input.files,
    ...(users
      ? { set: async (agent, machineGroups) => groupsOf(await runCommand(groupsCommand(users, agent.config.id, groupsFor({ config: { ...agent.config, machineGroups: [...machineGroups] } })), SANDBOX)) }
      : {}),
    exists: machineHasGroup,
    renewCli: (agentId) => input.externalAgents.restartIdle(agentId),
  });
}
