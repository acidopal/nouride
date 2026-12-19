/**
 * The heap routes: the daemon's memory counted by kind for an admin, and a snapshot written to a private file whose
 * answer is its path and size and nothing of what it holds.
 *
 * Mounted the way the daemon mounts them, with the real guard and real accounts. A marker string stands for a
 * conversation: it is held in memory for the whole test, so the snapshot file holds it, and no answer may.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { migrate } from "@/db/index.ts";
import { AuditLog } from "@/commons/audit.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { cheapPasswords } from "../helpers.ts";

const TOKEN = "control-token-for-tests-0000000000";
const MARKER = `marker-conversation-${crypto.randomUUID()}`;
/** The conversation, kept reachable so the engine cannot collect it before the snapshot is taken. */
const held: string[] = [];

let dir = "";
let db: SqliteDb;
let app: Hono;

beforeEach(async () => {
  held.push(MARKER + " the customer said their card number out loud");
  dir = mkdtempSync(join(tmpdir(), "heap-route-"));
  db = openDatabase(join(dir, "t.db"));
  await migrate(db);
  const users = new UserStore({ db, passwords: cheapPasswords });
  await users.create({ username: "vic", password: "operator-password-1", role: "operator", createdBy: "test" });
  const config = structuredClone(DEFAULT_CONFIG);
  config.daemon.dataDir = join(dir, "data");
  app = new Hono();
  mountControlRoutes(app, {
    ctx: { config, db, gateways: new Map(), startedAt: Date.now(), status: "ready", agentCount: 1, providerErrors: new Map() },
    token: TOKEN,
    audit: new AuditLog(db),
    users,
    files: {},
  } as unknown as ControlDeps);
});
afterEach(() => {
  held.length = 0;
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const send = (method: "GET" | "POST", path: string, cookie?: string) =>
  app.request(`/api/control${path}`, { method, headers: cookie ? { cookie } : { "x-nouride-token": TOKEN } }, { clientAddress: "203.0.113.10" });
const operatorCookie = async () => {
  const login = await app.request(
    "/api/control/auth/login",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "vic", password: "operator-password-1" }) },
    { clientAddress: "203.0.113.10" },
  );
  return (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};

describe("GET /heap", () => {
  test("an admin gets the resident size, the heap's numbers, and the kinds of object with the most first", async () => {
    const res = await send("GET", "/heap");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rssBytes: number; heapBytes: number; capacityBytes: number; objectCount: number; types: { type: string; count: number }[] };
    expect(body.rssBytes).toBeGreaterThan(0);
    expect(body.heapBytes).toBeGreaterThan(0);
    expect(body.capacityBytes).toBeGreaterThanOrEqual(body.heapBytes);
    expect(body.objectCount).toBeGreaterThan(0);
    expect(body.types.length).toBeGreaterThan(5);
    expect(body.types.some((row) => row.type === "string")).toBe(true);
    expect(body.types.map((row) => row.count)).toEqual([...body.types.map((row) => row.count)].sort((a, b) => b - a));
  });

  test("an operator is refused, and the answer holds none of the memory's content", async () => {
    const res = await send("GET", "/heap", await operatorCookie());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "admin only" });
  });

  test("the answer is numbers and type names: a string held in memory does not appear in it", async () => {
    const text = await (await send("GET", "/heap")).text();
    expect(text).not.toContain(MARKER);
    expect(text).not.toContain("card number");
  });
});

describe("POST /heap/snapshot", () => {
  test("an admin gets a path and a size; the file is the owner's alone, in the data folder, with the time in its name", async () => {
    const res = await send("POST", "/heap/snapshot");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { path: string; bytes: number };
    expect(Object.keys(body).sort()).toEqual(["bytes", "path"]);
    expect(body.path.startsWith(join(dir, "data", "heap") + "/")).toBe(true);
    expect(body.path).toMatch(/heap-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.heapsnapshot$/);
    expect(statSync(body.path).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "data", "heap")).mode & 0o777).toBe(0o700);
    expect(statSync(body.path).size).toBe(body.bytes);
  });

  test("the file holds what was in memory and the answer holds none of it", async () => {
    const res = await send("POST", "/heap/snapshot");
    const text = await res.text();
    expect(text).not.toContain(MARKER);
    const { path } = JSON.parse(text) as { path: string };
    expect(readFileSync(path, "utf8")).toContain(MARKER);
  });

  test("an operator is refused and no file is written", async () => {
    const res = await send("POST", "/heap/snapshot", await operatorCookie());
    expect(res.status).toBe(403);
    expect(() => statSync(join(dir, "data", "heap"))).toThrow();
  });
});
