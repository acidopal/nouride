/**
 * The Agents page's way to the pins (`POST /agents/pins`): the whole list, in its order, an admin's to change, since
 * every person's lists follow it. And `/status` after it: who is pinned, how many may be, and the agents in the box's
 * order.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { AgentRegistry } from "@nouride/persona";
import { migrate } from "@/db/index.ts";
import { AuditLog } from "@/commons/audit.store.ts";
import { agentPinsState } from "@/commons/daemon-state.ts";
import { DaemonStateStore } from "@/commons/daemon-state.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { cheapPasswords, writeAgentPack } from "../helpers.ts";

const TOKEN = "control-token-for-tests-0000000000";
/** Everything `/status` asks for that this test does not look at answers with nothing. */
const anything: unknown = new Proxy(function () {}, { get: (_target, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : anything), apply: () => anything });
let dir = "";
let db: SqliteDb;
let app: Hono;
let registry: AgentRegistry;
let audit: AuditLog;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "agent-pins-route-"));
  for (const id of ["nouva", "nix", "nero", "nexa"]) await writeAgentPack(join(dir, "agents"), { id });
  db = openDatabase(join(dir, "t.db"));
  await migrate(db);
  const config = structuredClone(DEFAULT_CONFIG);
  config.daemon.orchestrator = "nouva";
  registry = await AgentRegistry.create({ agentsDir: join(dir, "agents"), llmDefaults: config.llm.defaults, pins: agentPinsState(new DaemonStateStore(db)), orchestrator: () => config.daemon.orchestrator });
  audit = new AuditLog(db);
  const users = new UserStore({ db, passwords: cheapPasswords });
  await users.create({ username: "ola", password: "operator-password-1", role: "operator", createdBy: "test" });
  app = new Hono();
  mountControlRoutes(app, {
    ctx: { config, db, gateways: new Map(), startedAt: Date.now(), status: "ready", agentCount: 4, providerErrors: new Map() },
    token: TOKEN,
    audit,
    users,
    files: {},
    registry,
    pipeline: anything,
    providers: anything,
    approvals: anything,
  } as unknown as ControlDeps);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(
    `/api/control${path}`,
    { method, headers: { ...(cookie ? { cookie } : { "x-nouride-token": TOKEN }), "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
    { clientAddress: "203.0.113.10" },
  );
const status = async () => {
  const body = (await (await call("GET", "/status")).json()) as { pins: unknown; agents: { id: string }[] };
  return { pins: body.pins, agents: body.agents.map((agent) => agent.id) };
};

describe("the pinned agents", () => {
  test("are set whole, in their order; /status then names them, how many may be, and lists the agents in that order", async () => {
    expect(await status()).toEqual({ pins: { ids: [], limit: 11 }, agents: ["nouva", "nero", "nexa", "nix"] });

    const pinned = await call("POST", "/agents/pins", { pins: ["nix", "nero"] });
    expect({ status: pinned.status, body: await pinned.json() }).toEqual({ status: 200, body: { ok: true, pins: ["nix", "nero"] } });
    expect(await status()).toEqual({ pins: { ids: ["nix", "nero"], limit: 11 }, agents: ["nouva", "nix", "nero", "nexa"] });

    // A drag is the list in its new order; an unpin, the list without it.
    await call("POST", "/agents/pins", { pins: ["nero", "nix"] });
    expect((await status()).agents).toEqual(["nouva", "nero", "nix", "nexa"]);
    await call("POST", "/agents/pins", { pins: ["nix"] });
    expect(await status()).toEqual({ pins: { ids: ["nix"], limit: 11 }, agents: ["nouva", "nix", "nero", "nexa"] });

    const said = audit.recent(10).filter((entry) => entry.action === "agents_pinned");
    expect(said.map((entry) => entry.details)).toContainEqual({ pins: ["nix"], before: ["nero", "nix"] });
  });

  test("what cannot be pinned is refused with why, and what was pinned stays", async () => {
    await call("POST", "/agents/pins", { pins: ["nix"] });
    for (const [pins, error] of [
      [["nix", "nouva"], "nouva is the orchestrator: it is first whatever is pinned"],
      [["nobody"], 'no agent "nobody"'],
      [["nix", "nix"], "an agent is pinned once"],
    ] as const) {
      const refused = await call("POST", "/agents/pins", { pins });
      // The page offers none of these, so what a person reads is that their page is behind.
      expect({ status: refused.status, body: await refused.json() }).toEqual({ status: 400, body: { error, plain: "The pinned agents were not changed: this page is out of date. Reload it and try again." } });
    }
    for (const body of [{}, { pins: "nix" }, { pins: ["nix", 3] }]) expect((await call("POST", "/agents/pins", body)).status).toBe(400);
    expect(registry.pins()).toEqual(["nix"]);
  });

  test("are an admin's to change: an operator is refused, in words a person reads", async () => {
    const login = await call("POST", "/auth/login", { username: "ola", password: "operator-password-1" });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const refused = await call("POST", "/agents/pins", { pins: ["nix"] }, cookie);
    expect({ status: refused.status, body: await refused.json() }).toEqual({ status: 403, body: { error: "admin only", plain: "Only an admin changes which agents are pinned and their order." } });
    expect(registry.pins()).toEqual([]);
  });
});
