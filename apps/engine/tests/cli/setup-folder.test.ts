/**
 * `nouride setup`'s project folder for the first agent (`cli/setup-folder.ts`): written into its pack and said in the
 * card's sentences where the agents share Nouride's own user; refused, nothing written, where it is not a folder. The
 * helper is found by a stand-in here: no test reaches a machine's own helper.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GlobalConfig } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { setupFolder } from "@/cli/setup-folder.ts";
import { tempDir } from "../helpers.ts";

let root = "";
let config: GlobalConfig;
const noHelper = async () => ({ users: null, reason: "not here" });

beforeEach(() => {
  root = tempDir("setup-folder");
  config = structuredClone(DEFAULT_CONFIG);
  config.daemon.dataDir = join(root, ".nouride", "data");
  config.daemon.agentsDir = join(root, ".nouride", "agents");
  config.daemon.workspaceDir = join(root, ".nouride", "workspace");
  mkdirSync(join(config.daemon.agentsDir, "nouva"), { recursive: true });
  writeFileSync(join(config.daemon.agentsDir, "nouva", "config.toml"), '[llm]\nprovider = "test"\n');
  mkdirSync(join(root, "projects"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a folder that is there is written into the new agent's pack and said as the card says it", async () => {
  const given = await setupFolder(config, "nouva", "Nouva", join(root, "projects"), noHelper);
  expect(given).toEqual({ written: true, said: `Nouva can read and write ${join(root, "projects")}.` });
  expect(readFileSync(join(config.daemon.agentsDir, "nouva", "config.toml"), "utf8")).toContain(`[workspace]\nroots = ["${join(root, "projects")}"]`);
});

test("one that is not there, or not a full path, is said and nothing is written", async () => {
  expect(await setupFolder(config, "nouva", "Nouva", join(root, "nowhere"), noHelper)).toEqual({ written: false, said: `There is no folder at ${join(root, "nowhere")}.` });
  expect((await setupFolder(config, "nouva", "Nouva", "projects", noHelper)).said).toContain("is not a full path");
  expect(readFileSync(join(config.daemon.agentsDir, "nouva", "config.toml"), "utf8")).not.toContain("[workspace]");
});
