/**
 * The Sign-ins on the Secrets page (`routes/sign-ins.ts`): which agent is signed in to which site, for anyone signed
 * in to the dashboard, never what a sign-in holds; and one taken from an agent by an admin, its copy deleted with it,
 * the others' left. Over a real registry, database, audit log and files.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { AgentRegistry } from "@nouride/persona";
import { migrate } from "@/db/index.ts";
import { AuditLog } from "@/commons/audit.store.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { AgentCopies } from "@/modules/setup/agent-copies.ts";
import { SignInStore } from "@/modules/setup/sign-ins.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { cheapPasswords, tempDir } from "../helpers.ts";

const TOKEN = "control-token-for-tests-0000000000";
const X = { site: "x.com", account: "@nouride_ai" };
const PLACE = "browser/profiles/x-nouride";

let dir = "";
let db: SqliteDb;
let store: SignInStore;
let audit: AuditLog;
let users: UserStore;
let registry: AgentRegistry;
let app: Hono;

const profile = (agent: string) => join(dir, "workspace", "private", agent, PLACE);
const row = (agentId: string, more: Partial<Parameters<SignInStore["save"]>[0]> = {}) => store.save({ agentId, ...X, place: PLACE, signedInAt: 1_760_000_000_000, shared: true, givenBy: null, ...more });

function mount(copies: boolean): void {
  app = new Hono();
  mountControlRoutes(app, {
    ctx: { config: structuredClone(DEFAULT_CONFIG), db, gateways: new Map(), startedAt: Date.now(), status: "ready", agentCount: 2, providerErrors: new Map() },
    token: TOKEN,
    audit,
    users,
    registry,
    ...(copies ? { agentCopies: new AgentCopies({ registry, signIns: store, workspaceDir: join(dir, "workspace"), audit, browsers: () => [] }) } : {}),
  } as unknown as ControlDeps);
}

beforeEach(async () => {
  dir = tempDir("sign-ins-route");
  for (const id of ["nouva", "nestor"]) {
    mkdirSync(join(dir, "agents", id), { recursive: true });
    writeFileSync(join(dir, "agents", id, "IDENTITY.md"), `# IDENTITY\n- Name: ${id[0]!.toUpperCase()}${id.slice(1)}\n`);
    writeFileSync(join(dir, "agents", id, "config.toml"), '[llm]\nprovider = "test"\n');
    mkdirSync(profile(id), { recursive: true });
    writeFileSync(join(profile(id), "Local State"), "{}");
  }
  db = openDatabase(join(dir, "t.db"));
  await migrate(db);
  store = new SignInStore(db);
  audit = new AuditLog(db);
  users = new UserStore({ db, passwords: cheapPasswords });
  await users.create({ username: "oli", password: "operator-password-1", role: "operator", createdBy: "test" });
  await users.create({ username: "vera", password: "viewer-password-01", role: "viewer", createdBy: "test" });
  registry = await AgentRegistry.create({ agentsDir: join(dir, "agents"), llmDefaults: { provider: "test", model: "m", maxTokens: 1000, temperature: 0.5 }, knownProviders: ["test"] });
  row("nouva");
  row("nestor", { signedInAt: 0, givenBy: "nouva" });
  mount(true);
});
afterEach(() => {
  chmodSync(join(dir, "workspace", "private", "nestor", "browser", "profiles"), 0o700);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (method: string, path: string, cookie?: string) =>
  app.request(`/api/control${path}`, { method, headers: { ...(cookie ? { cookie } : { "x-nouride-token": TOKEN }), "content-type": "application/json" } }, { clientAddress: "203.0.113.10" });
async function cookieOf(username: string, password: string): Promise<string> {
  const res = await app.request("/api/control/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) }, { clientAddress: "203.0.113.10" });
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}
const at = (agent: string, site = X.site, account = X.account) => `/sign-ins?agent=${agent}&site=${encodeURIComponent(site)}&account=${encodeURIComponent(account)}`;

describe("listed", () => {
  test("for anyone signed in: the site, the account, the agent and where it is; one not there yet has no date, and one of an agent that is gone is left out", async () => {
    row("gone");
    const vera = await cookieOf("vera", "viewer-password-01");
    const res = await call("GET", "/sign-ins", vera);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      signIns: [
        { agentId: "nestor", ...X, place: PLACE, signedInAt: null },
        { agentId: "nouva", ...X, place: PLACE, signedInAt: 1_760_000_000_000 },
      ],
    });
  });

  test("a daemon with none of it says so, to the list and to the change", async () => {
    mount(false);
    for (const method of ["GET", "DELETE"]) {
      const res = await call(method, method === "GET" ? "/sign-ins" : at("nestor"));
      expect({ method, status: res.status, plain: ((await res.json()) as { plain: string }).plain }).toMatchObject({ method, status: 501, plain: expect.stringMatching(/\w/) });
    }
  });
});

describe("taken from an agent", () => {
  test("by an admin: its copy deleted, its row gone, recorded with who did it; the others' stay", async () => {
    const res = await call("DELETE", at("nestor"));
    expect({ status: res.status, body: await res.json() }).toEqual({ status: 200, body: { ok: true } });
    expect([existsSync(profile("nestor")), existsSync(profile("nouva"))]).toEqual([false, true]);
    expect(store.all().map((one) => one.agentId)).toEqual(["nouva"]);
    expect(audit.ofActions(["sign_in_removed"])).toMatchObject([{ agentId: "nestor", details: { ...X } }]);
  });

  test("by nobody else", async () => {
    for (const [name, password] of [["oli", "operator-password-1"], ["vera", "viewer-password-01"]] as const) {
      const res = await call("DELETE", at("nestor"), await cookieOf(name, password));
      expect({ name, status: res.status }).toEqual({ name, status: 403 });
    }
    expect(existsSync(profile("nestor"))).toBe(true);
    expect(store.all()).toHaveLength(2);
  });

  test("a call that names less than all of it is refused, and one that is not there says so", async () => {
    for (const path of ["/sign-ins", "/sign-ins?agent=nestor", "/sign-ins?agent=nestor&site=x.com", at("nestor", "x.com", " ")]) {
      const res = await call("DELETE", path);
      expect({ path, status: res.status }).toEqual({ path, status: 400 });
    }
    for (const path of [at("nestor", "x.com", "@other"), at("nash"), at("nestor", "../../nouva")]) {
      const res = await call("DELETE", path);
      expect({ path, status: res.status, plain: ((await res.json()) as { plain: string }).plain }).toEqual({ path, status: 404, plain: "That sign-in is not there any more. Reload the page." });
    }
    expect([existsSync(profile("nestor")), existsSync(profile("nouva"))]).toEqual([true, true]);
  });

  test.skipIf(process.getuid?.() === 0)("one that cannot be deleted whole stays listed, and says so", async () => {
    chmodSync(join(dir, "workspace", "private", "nestor", "browser", "profiles"), 0o500);
    const res = await call("DELETE", at("nestor"));
    expect({ status: res.status, body: await res.json() }).toEqual({
      status: 500,
      body: { error: `Not all of ${PLACE} in Nestor's private folder could be deleted, so it is still listed.`, plain: "Not all of it could be deleted, so it is still listed. Try again in a moment." },
    });
    expect(store.all().map((one) => one.agentId)).toEqual(["nestor", "nouva"]);
  });
});
