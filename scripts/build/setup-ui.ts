/**
 * What a build runs for the private tree before it bundles an edition that carries the appliance plugin: that tree's
 * own install, then the setup console's page.
 *
 * `internals/pro` is a workspace of its own with its own lockfile. The install covers the setup console's tools and the
 * one package of this repository the plugin takes as a copy; without it the bundle stops at a module it cannot resolve.
 * The page (`src/ui`) is rebuilt into the one HTML file the plugin embeds, so the binary never ships a page older than
 * its source. Nothing is run where the private checkout is absent: the committed page stands in.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { APPLIANCE, type EditionSpec } from "./edition.ts";

export interface BuildStep {
  cmd: string[];
  label: string;
  cwd: string;
}

export function setupUiSteps(edition: EditionSpec, root: string): BuildStep[] {
  const plugin = join(root, APPLIANCE.pkgDir ?? APPLIANCE.dir);
  if (!edition.bundles.includes(APPLIANCE) || !existsSync(join(plugin, "package.json"))) return [];
  return [
    // Every build, not only when node_modules is missing, which left a stale install from an older lockfile
    // unrefreshed; frozen, a current one is a link step.
    { cmd: ["bun", "install", "--frozen-lockfile"], label: "internals/pro install", cwd: join(root, APPLIANCE.dir) },
    { cmd: ["bun", "run", "build:ui"], label: "setup-ui build", cwd: plugin },
  ];
}
