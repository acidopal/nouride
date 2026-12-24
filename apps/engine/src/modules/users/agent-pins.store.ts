/**
 * What each account pinned of the agents, in its order (`agent_pins`, migration 109): the Agents page's pins, which
 * every list that account looks at follows, and who its own chats' agents are told of (`packages/persona`'s
 * `agent-order.ts`). Read at each use, so a pin is followed at once by everything.
 */

import type { AgentPins } from "@nouride/persona";
import type { SqliteDb } from "@nouride/runtime";

export class AgentPinStore implements AgentPins {
  constructor(private readonly db: SqliteDb) {}

  of(account: string): string[] {
    return this.db.prepare<{ agent_id: string }>("SELECT agent_id FROM agent_pins WHERE user_id = ? ORDER BY place").all(account).map((row) => row.agent_id);
  }

  save(account: string, ids: readonly string[]): void {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM agent_pins WHERE user_id = ?").run(account);
      // The list as one JSON array, read by `json_each`: one statement for however many there are.
      this.db.prepare("INSERT INTO agent_pins (user_id, agent_id, place) SELECT ?, value, key FROM json_each(?)").run(account, JSON.stringify(ids));
    });
  }

  keepOnly(ids: readonly string[]): void {
    this.db.prepare("DELETE FROM agent_pins WHERE agent_id NOT IN (SELECT value FROM json_each(?))").run(JSON.stringify(ids));
  }
}
