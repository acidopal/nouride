/**
 * What the systemd unit this daemon runs in does after a clean exit, read from systemd itself.
 *
 * A restart and an update end the process cleanly and leave its supervisor to start it again. The unit Nouride writes
 * has `Restart=always`; a unit someone wrote by hand may have `on-failure` or `no`, where a clean exit starts nothing
 * and a restart is a stop. `detectSupervisor` takes the answer, so the restart is refused before it happens.
 */

import { fileExists, readTextFile, runCommand } from "@nouride/runtime";
import { detectSupervisor, type SupervisorInfo } from "@/service/supervisor.ts";

/** The unit at the end of this process's cgroup path, and whether it is a user manager's. */
export function unitOfCgroup(cgroup: string): { unit: string; user: boolean } | null {
  const path = cgroup.split("\n").map((line) => line.split(":").slice(2).join(":")).find((rest) => rest.startsWith("/")) ?? "";
  const unit = path.split("/").reverse().find((part) => part.endsWith(".service"));
  if (!unit || /^user@\d+\.service$/.test(unit)) return null;
  return { unit, user: path.includes("/user@") };
}

/** Its `Restart=` value, or null where it could not be read: not under systemd, or systemctl did not answer. */
async function systemdRestartOfThisProcess(env: Record<string, string | undefined> = process.env): Promise<string | null> {
  const cgroup = await readTextFile("/proc/self/cgroup").catch(() => "");
  const found = unitOfCgroup(cgroup);
  if (!found) return null;
  // A user manager is reached through its runtime folder, which a user unit is given and a system unit needs not.
  const runEnv: Record<string, string> = { PATH: "/usr/bin:/bin" };
  if (found.user && env.XDG_RUNTIME_DIR) runEnv.XDG_RUNTIME_DIR = env.XDG_RUNTIME_DIR;
  const ran = await runCommand(["systemctl", ...(found.user ? ["--user"] : []), "show", "--property=Restart", "--value", found.unit], {
    env: runEnv,
    cwd: "/",
    maxOutputBytes: 4096,
    timeoutMs: 5000,
  }).catch(() => null);
  const value = ran?.exitCode === 0 ? ran.stdout.trim() : "";
  return value || null;
}

/** The supervisor of this process, with its systemd unit's `Restart=` read where there is one. */
export async function supervisorHere(): Promise<SupervisorInfo> {
  return detectSupervisor({ inContainer: await fileExists("/.dockerenv"), systemdRestart: await systemdRestartOfThisProcess() });
}
