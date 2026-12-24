/** What kind of install this is to its license: how it becomes Pro, and whether Nouverse runs it for its owner. */

import type { LicenseHeld, LicenseInstall } from "@nouride/wire";
import type { InstallFacts } from "@/modules/update/facts.ts";
import { hostedByNouverse } from "@/service/supervisor.ts";

/**
 * Whether Nouride Home runs this daemon: its Android app says so to it, and its Mac app keeps it in a folder of its own.
 * From this machine, never from who is asking: the page is opened from the app and from a browser alike.
 */
function inHomeApp(env: Record<string, string | undefined>, installDir: string): boolean {
  return env.NOURIDE_SUPERVISOR_MODE?.trim() === "nouride-home" || installDir.split("/").some((part) => part.startsWith("tech.nouverse.nouride.home"));
}

export function installKind(facts: Pick<InstallFacts, "supervisor" | "compiled" | "restartsOnExit" | "installDirWritable" | "installDir">, env: Record<string, string | undefined>): LicenseInstall {
  if (inHomeApp(env, facts.installDir)) return "home_app";
  if (facts.supervisor === "docker") return "container";
  // It swaps its own files and ends, so both have to be its own to do, and something has to start it again.
  return facts.compiled && facts.installDirWritable && facts.restartsOnExit ? "self" : "by_hand";
}

/**
 * Whose Nouride this is, where Nouverse runs it for them: a Pro in a pod on its cluster, which is given no license of
 * its own. The account it was made for is its first admin, where it signs in with Nouverse. Undefined for every other
 * install, one in a container of its owner's included.
 */
export function hostedFor(edition: string, signIn: boolean, env: Record<string, string | undefined>): LicenseHeld["owner"] | undefined {
  if (!hostedByNouverse(edition, env)) return undefined;
  const email = env.INITIAL_ADMIN_USERNAME?.trim() ?? "";
  return signIn && email.includes("@") ? { email, name: "" } : null;
}
