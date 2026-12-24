/**
 * Migration 109 (`agent_pins`) on a database as the release before it left it (schema 108): the one list of pinned
 * agents the install had is the start of every account there is, once, so nobody's lists change at the update. An
 * account made afterwards starts with none, and what each pins from then on is its own through every later start.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { removePath, type SqliteDb } from "@nouride/runtime";
import { openAndMigrate } from "@/db/index.ts";
import { MIGRATIONS } from "@/db/migrations.ts";
import { AgentPinStore } from "@/modules/users/agent-pins.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { cheapPasswords, tempDir } from "../helpers.ts";

const dirs: string[] = [];
const open: SqliteDb[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const dir of dirs.splice(0)) removePath(dir);
});

const usersOf = (db: SqliteDb) => new UserStore({ db, passwords: cheapPasswords });
const account = async (db: SqliteDb, username: string, role: "admin" | "operator" | "viewer") => (await usersOf(db).create({ username, password: "correct horse battery", role, createdBy: "test" })).id;
/** The rows of the old list, by the name it was kept under. */
const oldRows = (db: SqliteDb) => db.prepare<{ value: string }>("SELECT value FROM daemon_state WHERE name = 'agent-pins'").all().map((row) => row.value);

async function opened(path: string, upTo?: number): Promise<SqliteDb> {
  const db = await openAndMigrate(path, ...(upTo === undefined ? [] : [MIGRATIONS.filter((one) => one.version <= upTo)]));
  open.push(db);
  return db;
}

/** The database of that release with these accounts, and `value` as its one list; closed again. */
async function before(value: string | null, accounts: Parameters<typeof account>[2][]): Promise<{ path: string; ids: string[] }> {
  const dir = tempDir("pins-upgrade");
  dirs.push(dir);
  const path = join(dir, "nouride.db");
  const old = await openAndMigrate(path, MIGRATIONS.filter((one) => one.version <= 108));
  const ids: string[] = [];
  for (const [at, role] of accounts.entries()) ids.push(await account(old, `person-${at}`, role));
  if (value !== null) old.prepare("INSERT INTO daemon_state (name, value, updated_at) VALUES ('agent-pins', ?, 1)").run(value);
  // Another state beside it, which the upgrade has no business with.
  old.prepare("INSERT INTO daemon_state (name, value, updated_at) VALUES ('paused-agents', '{\"paused\":[\"nero\"]}', 1)").run();
  old.close();
  return { path, ids };
}

describe("upgrading an install whose agents were pinned for everybody", () => {
  test("every account there is starts with that list in its order, an account made later with none, and it happens once", async () => {
    // An id with a quote and one twice: whatever the row held is read, and an agent is pinned once.
    const { path, ids } = await before(JSON.stringify(["nix", "nero", "o'neil", "nix", "agp"]), ["admin", "operator", "viewer"]);
    const db = await opened(path);
    expect(db.userVersion()).toBe(MIGRATIONS.at(-1)!.version);
    const pins = new AgentPinStore(db);
    for (const id of ids) expect(pins.of(id)).toEqual(["nix", "nero", "o'neil", "agp"]);
    expect(oldRows(db)).toEqual([]);
    expect(db.prepare<{ value: string }>("SELECT value FROM daemon_state WHERE name = 'paused-agents'").get()?.value).toBe('{"paused":["nero"]}');

    const [admin, operator, viewer] = ids as [string, string, string];
    const later = await account(db, "nadine", "operator");
    expect(pins.of(later)).toEqual([]);

    // From here each is its own: one orders them anew, one lets go of them all.
    pins.save(admin, ["agp", "nix"]);
    pins.save(operator, []);
    // A second start finds nothing left to hand out, and changes nobody's.
    db.close();
    open.length = 0;
    const again = new AgentPinStore(await opened(path));
    expect([again.of(admin), again.of(operator), again.of(viewer), again.of(later)]).toEqual([["agp", "nix"], [], ["nix", "nero", "o'neil", "agp"], []]);
  });

  test("an install where nobody pinned, or with no account yet, comes through with none", async () => {
    const unpinned = await before(null, ["admin"]);
    expect(new AgentPinStore(await opened(unpinned.path)).of(unpinned.ids[0]!)).toEqual([]);
    const alone = await before(JSON.stringify(["nix"]), []);
    const db = await opened(alone.path);
    expect([db.prepare<{ n: number }>("SELECT COUNT(*) AS n FROM agent_pins").get()!.n, oldRows(db)]).toEqual([0, []]);
  });

  test("a row that is no list of ids stops no start: what is an id in it is kept, and the rest is let go of", async () => {
    for (const [value, kept] of [
      ["not json at all", []],
      ['"nix"', []],
      ['{"pinned":["nix"]}', []],
      ["7", []],
      ["null", []],
      ['["nix", 3, null, {"id":"agp"}, "nero"]', ["nix", "nero"]],
    ] as const) {
      const at = await before(value, ["admin"]);
      const db = await opened(at.path);
      expect([value, new AgentPinStore(db).of(at.ids[0]!), oldRows(db)]).toEqual([value, [...kept], []]);
    }
  });
});
