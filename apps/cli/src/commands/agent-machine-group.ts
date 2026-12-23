import { DIM, GREEN, RESET, emit, say, usageError } from "@nouride/cli-kit";
import type { Client } from "@nouride/cli-kit";
import type { AgentMachineGroups, MachineGroupChanged } from "@nouride/wire";

const USAGE = "Usage: nouride agent machine-group add <id> <group> | rm <id> <group> | list <id>";

/**
 * `nouride agent machine-group add|rm|list`: the machine's groups an agent's user is in beside Nouride's own, such as
 * `docker`, written into its pack and given by the root helper at once (`setup/machine-groups.ts`). Run by an agent
 * through its `nouride` tool, an admin is asked first, at every level.
 */
export async function machineGroupCommand(client: Client, args: string[]): Promise<void> {
  const [verb, id, group] = args;
  if (verb !== "add" && verb !== "rm" && verb !== "list") usageError(verb ? `\`nouride agent machine-group\` has no "${verb}".` : "Add, remove or list?", USAGE);
  if (!id) usageError("Which agent?", USAGE);
  if (verb === "list") {
    const answer = await client.get<AgentMachineGroups>(`/agents/${id}/machine-groups`);
    emit(answer);
    if (!answer.given) say(`${DIM}On this install the agents run as Nouride's own user: no agent has groups of its own.${RESET}`);
    else if (answer.groups.length === 0) say(`${DIM}${id} was given no group of this machine's. Give one with \`nouride agent machine-group add ${id} <group>\`.${RESET}`);
    else for (const one of answer.groups) say(`${GREEN}●${RESET} ${one}`);
    return;
  }
  if (!group) usageError("Which group?", USAGE);
  const answer =
    verb === "add"
      ? await client.post<MachineGroupChanged>(`/agents/${id}/machine-groups`, { group })
      : await client.del<MachineGroupChanged>(`/agents/${id}/machine-groups?group=${encodeURIComponent(group)}`);
  emit(answer);
  say(`${GREEN}✓${RESET} ${answer.said}`);
}
