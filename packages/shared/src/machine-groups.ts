/**
 * The machine's groups an agent's user may be given beside Nouride's own (`[security] machine_groups` in its pack):
 * the names refused before the root helper is asked.
 *
 * The helper is what holds the rule (`packages/isolation/root/nouride-run/src/groups.rs`): it refuses these and, by
 * what it finds on the machine, the daemon's own group and a group the machine does not have. Refused here too, so a
 * pack says it at load and a person is never asked to approve what would be refused.
 */

/** The groups that administer a machine: the helper's `NEVER`, held to it by `machine-groups.test.ts`. */
export const NEVER_AN_AGENTS_GROUPS: readonly string[] = ["root", "sudo", "wheel", "adm", "shadow"];

/** The groups whose members control the whole machine: a container run as root, a disk read raw. */
const WHOLE_MACHINE: readonly string[] = ["docker", "lxd", "disk"];

/** Whether a member of `group` can do anything on the machine, which the question that gives it says. */
export function givesWholeMachine(group: string): boolean {
  return WHOLE_MACHINE.includes(group);
}

/** Why `group` is never given to an agent by name, or null where the helper is asked. */
export function machineGroupRefusal(group: string): string | null {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,31}$/.test(group)) return `${JSON.stringify(group)} is not a group's name`;
  if (NEVER_AN_AGENTS_GROUPS.includes(group)) return `${group} is a group that administers this machine, and is never given to an agent`;
  if (group.startsWith("nr-")) return `${group} is one of Nouride's own groups, which it gives by its own rules and never by name`;
  return null;
}
