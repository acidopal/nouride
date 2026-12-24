/**
 * The Agents page's way to the pins (`POST /agents/pins`): the whole list, in its order, each account's own to change
 * whatever its role, since nobody else's lists follow it. And `/status` after it: whom the account that asks pinned,
 * how many it may, and the agents in its own order. The control token is no account's: it pins nothing, and is
 * answered with nothing pinned.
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
import { AgentPinStore } from "@/modules/users/agent-pins.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { cheapPasswords, writeAgentPack } from "../helpers.ts";

const TOKEN = "control-token-for-tests-0000000000";
const PASSWORD = "a-password-for-tests-1";
/** Everything `/status` asks for that this test does not look at answers with nothing. */
const anything: unknown = new Proxy(function () {}, { get: (_target, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => "" : anything), apply: () => anything });
let dir = "";
let db: SqliteDb;
let app: Hono;
let audit: AuditLog;
let users: UserStore;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "agent-pins-route-"));
  for (const id of ["nouva", "nix", "nero", "nexa"]) await writeAgentPack(join(dir, "agents"), { id });
  db = openDatabase(join(dir, "t.db"));
  await migrate(db);
  const config = structuredClone(DEFAULT_CONFIG);
  config.daemon.orchestrator = "nouva";
  const registry = await AgentRegistry.create({ agentsDir: join(dir, "agents"), llmDefaults: config.llm.defaults, pins: new AgentPinStore(db), orchestrator: () => config.daemon.orchestrator });
  audit = new AuditLog(db);
  users = new UserStore({ db, passwords: cheapPasswords });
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
/** An account signed in, by the cookie of its session. */
async function signedIn(username: string, role: "admin" | "operator" | "viewer"): Promise<string> {
  await users.create({ username, password: PASSWORD, role, createdBy: "test" });
  const login = await call("POST", "/auth/login", { username, password: PASSWORD });
  return (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}
/** What `/status` says to whoever asks: the pins and the agents, in the order it lists them. */
const status = async (cookie?: string) => {
  const body = (await (await call("GET", "/status", undefined, cookie)).json()) as { pins: unknown; agents: { id: string }[] };
  return { pins: body.pins, agents: body.agents.map((agent) => agent.id) };
};
const pin = async (pins: unknown, cookie?: string) => {
  const answer = await call("POST", "/agents/pins", { pins }, cookie);
  return { status: answer.status, body: await answer.json() };
};
const NONE = { pins: { ids: [], limit: 11 }, agents: ["nouva", "nero", "nexa", "nix"] };

describe("the agents an account pinned", () => {
  test("are set whole, in their order; /status then names them, how many may be, and lists the agents in that order", async () => {
    const ana = await signedIn("ana", "admin");
    expect(await status(ana)).toEqual(NONE);

    expect(await pin(["nix", "nero"], ana)).toEqual({ status: 200, body: { ok: true, pins: ["nix", "nero"] } });
    expect(await status(ana)).toEqual({ pins: { ids: ["nix", "nero"], limit: 11 }, agents: ["nouva", "nix", "nero", "nexa"] });

    // A drag is the list in its new order; an unpin, the list without it.
    await pin(["nero", "nix"], ana);
    expect((await status(ana)).agents).toEqual(["nouva", "nero", "nix", "nexa"]);
    await pin(["nix"], ana);
    expect(await status(ana)).toEqual({ pins: { ids: ["nix"], limit: 11 }, agents: ["nouva", "nix", "nero", "nexa"] });

    const said = audit.recent(10).filter((entry) => entry.action === "agents_pinned");
    expect(said.map((entry) => [entry.actor, entry.details])).toContainEqual(["ana", { pins: ["nix"], before: ["nero", "nix"] }]);
  });

  test("are its own whatever its role: three accounts pin differently, and none sees another's order", async () => {
    const [ana, ola, vic] = [await signedIn("ana", "admin"), await signedIn("ola", "operator"), await signedIn("vic", "viewer")];
    // One that only looks changes nothing of the install, and pins for its own lists all the same.
    expect([(await pin(["nix"], ana)).status, (await pin(["nexa", "nix"], ola)).status, (await pin(["nero"], vic)).status]).toEqual([200, 200, 200]);
    expect((await call("POST", "/agents/nix/stop", {}, vic)).status).toBe(403);
    expect(await status(ana)).toEqual({ pins: { ids: ["nix"], limit: 11 }, agents: ["nouva", "nix", "nero", "nexa"] });
    expect(await status(ola)).toEqual({ pins: { ids: ["nexa", "nix"], limit: 11 }, agents: ["nouva", "nexa", "nix", "nero"] });
    expect(await status(vic)).toEqual({ pins: { ids: ["nero"], limit: 11 }, agents: ["nouva", "nero", "nexa", "nix"] });
    // An account made afterwards starts with none.
    expect(await status(await signedIn("nadine", "operator"))).toEqual(NONE);
    // An admin orders their own again: the others' stand.
    await pin(["nexa", "nero"], ana);
    expect([(await status(ola)).agents, (await status(vic)).agents]).toEqual([["nouva", "nexa", "nix", "nero"], ["nouva", "nero", "nexa", "nix"]]);
  });

  test("what cannot be pinned is refused with why, and what was pinned stays", async () => {
    const ana = await signedIn("ana", "admin");
    await pin(["nix"], ana);
    for (const [pins, error] of [
      [["nix", "nouva"], "nouva is the orchestrator: it is first whatever is pinned"],
      [["nobody"], 'no agent "nobody"'],
      [["nix", "nix"], "an agent is pinned once"],
    ] as const) {
      // The page offers none of these, so what a person reads is that their page is behind.
      expect(await pin(pins, ana)).toEqual({ status: 400, body: { error, plain: "The pinned agents were not changed: this page is out of date. Reload it and try again." } });
    }
    for (const body of [{}, { pins: "nix" }, { pins: ["nix", 3] }]) expect((await call("POST", "/agents/pins", body, ana)).status).toBe(400);
    expect((await status(ana)).pins).toEqual({ ids: ["nix"], limit: 11 });
  });

  test("are no part of what the control token sees or sets: it is no account's", async () => {
    await pin(["nix"], await signedIn("ana", "admin"));
    expect(await status()).toEqual(NONE);
    expect(await pin(["nix"])).toEqual({
      status: 403,
      body: { error: "pins are an account's own, and the control token has none", plain: "Sign in with an account to pin agents: each account has pins of its own." },
    });
  });
});
