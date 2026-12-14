/// <reference path="./text.d.ts" />
/**
 * The helper's two systemd units, written by `nouride service install` beside the daemon's own and copied into place
 * by install.sh; after that the helper writes them itself, from a release's signed templates (`template.ts`). Made
 * from the same config the daemon boots from, so the folders the helper serves are the ones boot asks it about
 * (`findAgentUsers`): one source, not a template and a config to keep in step.
 *
 * Their text is `root/set/nouride-run.socket.in` and `root/set/nouride-run@.service.in`, where each directive carries
 * its reason. A directive is added there as a line of its own and never changed: the daemon and the helper of every
 * earlier release run under the unit a later one wrote (`tests/contracts/helper-protocol.test.ts`).
 */

import daemonUnit from "../root/set/nouride.service.in" with { type: "text" };
import launcher from "../root/set/nouride.launcher.in" with { type: "text" };
import socketUnit from "../root/set/nouride-run.socket.in" with { type: "text" };
import serviceUnit from "../root/set/nouride-run@.service.in" with { type: "text" };
import { type HelperFolders } from "./helper.ts";
import { factsOf, renderTemplate, type Facts } from "./template.ts";

/** The daemon's own unit as a template, which `service/unit.ts` in the engine writes it from. */
export const DAEMON_UNIT_TEMPLATE: string = daemonUnit;

/** The `nouride` launcher root runs, as a template: what `doctor` holds an installed one to where no helper does. */
export const LAUNCHER_TEMPLATE: string = launcher;

/** `user` is the daemon's; `group` its group, the only one beside root that may connect. */
interface HelperUnitsInput {
  user: string;
  group: string;
  folders: HelperFolders;
}

/**
 * What the helper's units are written with: the group that may connect, and what the helper serves, as its command
 * line says it and as the folders it may write. Whole, not folder by folder: the unit's two lines are then one place
 * each in the template, and a line is never written differently for an install with more folders.
 */
export function helperFacts(o: HelperUnitsInput): Facts {
  const { workspace, reads, credentials } = o.folders;
  return factsOf({
    group: o.group,
    serve_args: ["--workspace", workspace, ...reads.flatMap((dir) => ["--reads", dir]), "--credentials", credentials, "--service-user", o.user].join(" "),
    // A folder not made yet is skipped (`-`), not a unit that fails to start.
    serve_paths: [workspace, ...reads, credentials].map((dir) => `-${dir}`).join(" "),
  });
}

/** The helper's units, by file name. */
export function helperUnits(o: HelperUnitsInput): Record<string, string> {
  const facts = helperFacts(o);
  return { "nouride-run.socket": renderTemplate(socketUnit, facts), "nouride-run@.service": renderTemplate(serviceUnit, facts) };
}
