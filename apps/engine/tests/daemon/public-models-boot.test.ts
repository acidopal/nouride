/**
 * The list of models Nouverse keeps, through the daemon as it boots: read from where the environment says, kept in its
 * database, and what an agent is planned by after a restart with the service gone. What the list says of a model is in
 * `tests/llm/public-models.test.ts`; this is the path.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveHttp } from "@nouride/runtime";
import { stateInFile } from "@/commons/daemon-state.store.ts";
import { eventually } from "../wait.ts";

let root = "";
const stops: (() => void)[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "nouride-public-models-"));
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  rmSync(root, { recursive: true, force: true });
});

/** A server on a port of its own that answers everything with `body`, and the paths it was asked for. */
function serve(body: unknown) {
  const paths: string[] = [];
  const server = serveHttp({ port: 0, hostname: "127.0.0.1", fetch: (req) => (paths.push(new URL(req.url).pathname), Response.json(body)) });
  stops.push(() => server.stop(true));
  return { port: server.port, paths, stop: () => server.stop(true) };
}

/** Start the daemon on this install, run `during` with a way to ask it for its agent's window, and stop it. */
async function booted(list: string, during: (window: () => Promise<unknown>) => Promise<void>): Promise<void> {
  const free = serve(null);
  free.stop();
  // Nothing from this shell may point the daemon at a real install.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NOURIDE_|NOUGATE_|INITIAL_ADMIN_)/.test(name) && !["HOST", "LOG_LEVEL"].includes(name)));
  const child = spawn("bun", [join(import.meta.dir, "../../src/index.ts")], {
    cwd: root,
    env: { ...env, PORT: String(free.port), TESTKEY: "k", NOURIDE_CONFIG: join(root, "config.toml"), NOURIDE_MODEL_CATALOG_URL: list },
  });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  try {
    await eventually(() => out.includes('"message":"nouride ready"') || child.exitCode !== null, 30_000, "the daemon to be ready");
    if (child.exitCode !== null) throw new Error(`the daemon did not start: ${out.slice(-2_000)}`);
    const headers = { "x-nouride-token": readFileSync(join(root, "data", ".control-token"), "utf8").trim() };
    await during(async () => ((await (await fetch(`http://127.0.0.1:${free.port}/api/control/status`, { headers })).json()) as { agents: { contextWindow: unknown }[] }).agents[0]!.contextWindow);
  } finally {
    child.kill("SIGTERM");
    if (child.exitCode === null) await new Promise((resolve) => child.on("close", resolve));
  }
}

test("an agent is planned by the list the environment names, and by its kept copy after a restart with the service gone", async () => {
  const gateway = serve({ data: [{ id: "kiro:claude-opus-5.5", context_window: 1_000_000 }] });
  const list = serve({ success: true, payload: { models: { "claude-opus-4-8": [1_000_000, 128_000] }, routes: { copilot: { "claude-opus-4-8": [168_000, 64_000] } } } });
  const address = `http://127.0.0.1:${list.port}/model-catalog`;
  for (const folder of ["memory", "agents/nouva"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "agents/nouva/IDENTITY.md"), "nouva\n");
  writeFileSync(join(root, "agents/nouva/config.toml"), '[llm]\nprovider = "gw"\nmodel = "copilot:claude-opus-4.8"\n');
  writeFileSync(
    join(root, "config.toml"),
    [
      "[daemon]",
      `data_dir = "${join(root, "data")}"`,
      `agents_dir = "${join(root, "agents")}"`,
      `workspace_dir = "${join(root, "workspace")}"`,
      "[memory]",
      `dir = "${join(root, "memory")}"`,
      "[nougate]",
      "in_process = false",
      "[providers.gw]",
      'kind = "openai"',
      `base_url = "http://127.0.0.1:${gateway.port}/v1"`,
      'api_key = "testkey"',
      "",
    ].join("\n"),
  );
  const planned = { tokens: 168_000, source: "catalog" };

  const db = join(root, "data/nouride.db");
  await booted(address, async (window) => {
    // Each asked for in the background by the first that needs it: the gateway's own listing, which says it is no model
    // server of the person's own, and then the list.
    await window();
    await eventually(() => stateInFile(db, "model-windows") !== null, 10_000, "the gateway's listing to be kept");
    await window();
    await eventually(() => stateInFile(db, "public-models") !== null, 10_000, "the list to be kept");
    expect(await window()).toEqual(planned);
  });
  list.stop();
  await booted(address, async (window) => expect(await window()).toEqual(planned));
  expect(list.paths).toEqual(["/model-catalog"]);
}, 90_000);
