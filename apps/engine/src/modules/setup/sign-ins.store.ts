/**
 * Which agent is signed in to which site, as which account, and where in its private folder (`sign_ins`): what an agent
 * that lacks a sign-in finds another's by, what a person's yes to a copy is kept as, and the Sign-ins on the Secrets
 * page. A household has a handful, so they are read whole at each use.
 */

import type { SqliteDb } from "@nouride/runtime";

/** One agent's sign-in to one site as one account. */
export interface SignIn {
  agentId: string;
  /** The site's host name. */
  site: string;
  /** As a person knows it: a handle, an address. */
  account: string;
  /** Its path in the agent's private folder. */
  place: string;
  /** When a person signed in to what this agent has; 0 before the copy it was given reached it. */
  signedInAt: number;
  /** A person allowed a copy of it from or to this agent: a new sign-in at one of those reaches the others unasked. */
  shared: boolean;
  /** The agent whose sign-in it was given a copy of; null where it signed in itself. */
  givenBy: string | null;
}

export interface SignInRows {
  /** Each one, by site, account and agent. */
  all(): SignIn[];
  /** Written, in place of the agent's own for that site and account where it has one. */
  save(row: SignIn): void;
  forget(row: Pick<SignIn, "agentId" | "site" | "account">): void;
}

interface Row {
  agent_id: string;
  site: string;
  account: string;
  place: string;
  signed_in_at: number;
  shared: number;
  given_by: string | null;
}

export class SignInStore implements SignInRows {
  constructor(private readonly db: SqliteDb) {}

  all(): SignIn[] {
    return this.db
      .prepare<Row>("SELECT agent_id, site, account, place, signed_in_at, shared, given_by FROM sign_ins ORDER BY site, account, agent_id")
      .all()
      .map((row) => ({ agentId: row.agent_id, site: row.site, account: row.account, place: row.place, signedInAt: row.signed_in_at, shared: row.shared === 1, givenBy: row.given_by }));
  }

  save(row: SignIn): void {
    this.db
      .prepare(
        `INSERT INTO sign_ins (agent_id, site, account, place, signed_in_at, shared, given_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (agent_id, site, account) DO UPDATE SET place = excluded.place, signed_in_at = excluded.signed_in_at, shared = excluded.shared, given_by = excluded.given_by`,
      )
      .run(row.agentId, row.site, row.account, row.place, row.signedInAt, row.shared ? 1 : 0, row.givenBy);
  }

  forget(row: Pick<SignIn, "agentId" | "site" | "account">): void {
    this.db.prepare("DELETE FROM sign_ins WHERE agent_id = ? AND site = ? AND account = ?").run(row.agentId, row.site, row.account);
  }
}
