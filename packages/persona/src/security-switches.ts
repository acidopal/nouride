/**
 * A pack's `[security]` switches, and the machine's groups it lists: what its agent's commands are handed beyond its
 * own folder. Each is refused at load by its file and field.
 */

import { ConfigError, machineGroupRefusal, type AgentConfig } from "@nouride/shared";

function flag(value: unknown, where: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new ConfigError(`${where} must be true or false`);
  return value;
}

/** `[security] machine_groups`, once each. A group never given is refused here, before the root helper is asked for it. */
function machineGroupsOf(value: unknown, where: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((one) => typeof one !== "string")) throw new ConfigError(`${where} must be an array of strings`);
  const declared = [...new Set(value as string[])];
  for (const group of declared) {
    const refusal = machineGroupRefusal(group);
    if (refusal) throw new ConfigError(`${where}: ${refusal}`);
  }
  return declared;
}

/**
 * `ssh_agent`, `credentials`, `shared_tools` and `machine_groups` as the agent's config holds them. Absent stays
 * absent, as `approvals` does: for a switch both absent and its default mean the same, but only a pack that wrote it
 * has decided, and the boot note about the socket an upgrade took away is for the packs that have not.
 */
export function securitySwitchesOf(
  security: { ssh_agent?: unknown; credentials?: unknown; shared_tools?: unknown; machine_groups?: unknown } | undefined,
  where: string,
): Pick<AgentConfig, "sshAgent" | "credentials" | "sharedTools" | "machineGroups"> {
  const sshAgent = flag(security?.ssh_agent, `${where} [security] ssh_agent`);
  const credentials = flag(security?.credentials, `${where} [security] credentials`);
  const sharedTools = flag(security?.shared_tools, `${where} [security] shared_tools`);
  const machineGroups = machineGroupsOf(security?.machine_groups, `${where} [security] machine_groups`);
  return {
    ...(sshAgent === undefined ? {} : { sshAgent }),
    ...(credentials === undefined ? {} : { credentials }),
    ...(sharedTools === undefined ? {} : { sharedTools }),
    ...(machineGroups.length === 0 ? {} : { machineGroups }),
  };
}
