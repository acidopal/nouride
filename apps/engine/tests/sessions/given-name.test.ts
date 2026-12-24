/**
 * The name a person gave a conversation outlives the conversation starting again. `/new`, `/reset` and the daily
 * rollover clear what a chat holds and the name a model gave that; a chat on Telegram is one row for good, and a name
 * its person gave it would be gone the next morning. Deleted, the conversation takes it along.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { removePath, type SqliteDb } from "@nouride/runtime";
import { sessionIdFor } from "@nouride/shared";
import { openAndMigrate } from "@/db/index.ts";
import { SessionStore } from "@/modules/sessions/sessions.store.ts";
import { tempDir } from "../helpers.ts";

let dir: string;
let db: SqliteDb;
beforeEach(async () => {
  dir = tempDir("nouride-given-name-");
  db = await openAndMigrate(join(dir, "test.db"));
});
afterEach(() => {
  db.close();
  removePath(dir);
});

const KEY = { agentId: "nouva", gatewayId: "telegram:nouva", chatId: "814" };
const ID = sessionIdFor(KEY);
const asked = (text: string, at = Date.now()) => [{ role: "user" as const, content: text, timestamp: at }];

test("started again, a conversation keeps the name its person gave it, and is given a new automatic one behind it", () => {
  const sessions = new SessionStore(db);
  sessions.save(KEY, asked("cek disk"), 1);
  sessions.nameOnce(ID, "Cek Disk", sessions.find(ID)!.startedAt);
  sessions.rename(KEY, "Kerjaan rumah");
  sessions.clear(KEY);
  expect(sessions.find(ID)?.title).toBe("Kerjaan rumah");
  sessions.save(KEY, asked("resep pempek"), 1);
  expect(sessions.nameOnce(ID, "Resep Pempek", sessions.find(ID)!.startedAt)).toBe(true);
  expect(sessions.find(ID)?.title).toBe("Kerjaan rumah");
  sessions.rename(KEY, null);
  expect(sessions.find(ID)?.title).toBe("Resep Pempek");
});

test("deleted, a conversation takes its name along: the next one in that chat has none", () => {
  const sessions = new SessionStore(db);
  sessions.save(KEY, asked("cek disk"), 1);
  sessions.rename(KEY, "Kerjaan rumah");
  sessions.delete(ID);
  sessions.save(KEY, asked("halo"), 1);
  expect(sessions.find(ID)?.title).toBeUndefined();
});

test("a new name moves no conversation in the list: what orders it is when something was last said", () => {
  const sessions = new SessionStore(db);
  sessions.save(KEY, asked("cek disk"), 1);
  const before = sessions.find(ID)!.updatedAt;
  db.prepare("UPDATE sessions SET updated_at = ? WHERE id = ?").run(before - 60_000, ID);
  sessions.rename(KEY, "Kerjaan rumah");
  expect(sessions.find(ID)?.updatedAt).toBe(before - 60_000);
});
