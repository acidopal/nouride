/**
 * Migration 112 (`sign_ins.circle`) on a database that had sign-ins written down before it: those a person had allowed
 * a copy of stay joined, as they were, and one an agent made for itself is joined to nobody.
 */

import { expect, test } from "bun:test";
import { join } from "node:path";
import { removePath } from "@nouride/runtime";
import { openAndMigrate } from "@/db/index.ts";
import { MIGRATIONS } from "@/db/migrations.ts";
import { SignInStore } from "@/modules/setup/sign-ins.store.ts";
import { tempDir } from "../helpers.ts";

test("sign-ins from before keep all they had, a yes as one circle to that site and account", async () => {
  const dir = tempDir("circles-upgrade");
  const path = join(dir, "nouride.db");
  const old = await openAndMigrate(path, MIGRATIONS.filter((one) => one.version <= 111));
  for (const [agent, shared, givenBy] of [["nestor", 1, "nouva"], ["nexa", 0, null], ["nouva", 1, null]] as const) {
    old.prepare("INSERT INTO sign_ins (agent_id, site, account, place, signed_in_at, shared, given_by) VALUES (?, 'x.com', '@a', 'browser/profiles/x', 5, ?, ?)").run(agent, shared, givenBy);
  }
  old.close();
  const db = await openAndMigrate(path);
  const row = { site: "x.com", account: "@a", place: "browser/profiles/x", signedInAt: 5 };
  const store = new SignInStore(db);
  const before = [
    { agentId: "nestor", ...row, circle: 1, givenBy: "nouva" },
    { agentId: "nexa", ...row, circle: 0, givenBy: null },
    { agentId: "nouva", ...row, circle: 1, givenBy: null },
  ];
  expect(store.all()).toEqual(before);
  // Since then the same one is written down for each place an agent has it in, and forgotten for that one alone.
  const second = { ...before[1]!, place: "browser/state/x.json" };
  store.save(second);
  store.save({ ...second, signedInAt: 9 });
  expect(store.all().filter((one) => one.agentId === "nexa")).toEqual([before[1]!, { ...second, signedInAt: 9 }]);
  store.forget(second);
  expect(store.all()).toEqual(before);
  db.close();
  removePath(dir);
});
