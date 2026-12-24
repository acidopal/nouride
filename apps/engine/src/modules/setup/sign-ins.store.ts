/**
 * Which agent is signed in to which site, as which account, and where in its private folder (`sign_ins`): what an agent
 * that lacks a sign-in finds another's by, what a person's yes to a copy is kept as, and the Sign-ins on the Secrets
 * page. A household has a handful, so they are read whole at each use.
 */

import type { SqliteDb } from "@nouride/runtime";

/** One agent's sign-in to one site as one account, in one place: it may have the same one in two browsers. */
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
  /**
   * The circle of agents a person's yes to a copy joined it to, by its number: a new sign-in at one of them reaches the
   * others unasked. 0: none, the agent signed in for itself and gave it to nobody.
   */
  circle: number;
  /** The agent whose sign-in it was given a copy of; null where it signed in itself. */
  givenBy: string | null;
}

export interface SignInRows {
  /** Each one, by site, account, agent and place. */
  all(): SignIn[];
  /** Written, in place of what is written down for that same sign-in at that same place. */
  save(row: SignIn): void;
  forget(row: Pick<SignIn, "agentId" | "site" | "account" | "place">): void;
}

interface Row {
  agent_id: string;
  site: string;
  account: string;
  place: string;
  signed_in_at: number;
  circle: number;
  given_by: string | null;
}

export class SignInStore implements SignInRows {
  constructor(private readonly db: SqliteDb) {}

  all(): SignIn[] {
    return this.db
      .prepare<Row>("SELECT agent_id, site, account, place, signed_in_at, circle, given_by FROM sign_ins ORDER BY site, account, agent_id, place")
      .all()
      .map((row) => ({ agentId: row.agent_id, site: row.site, account: row.account, place: row.place, signedInAt: row.signed_in_at, circle: row.circle, givenBy: row.given_by }));
  }

  save(row: SignIn): void {
    this.db
      .prepare(
        `INSERT INTO sign_ins (agent_id, site, account, place, signed_in_at, circle, given_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (agent_id, site, account, place) DO UPDATE SET signed_in_at = excluded.signed_in_at, circle = excluded.circle, given_by = excluded.given_by`,
      )
      .run(row.agentId, row.site, row.account, row.place, row.signedInAt, row.circle, row.givenBy);
  }

  forget(row: Pick<SignIn, "agentId" | "site" | "account" | "place">): void {
    this.db.prepare("DELETE FROM sign_ins WHERE agent_id = ? AND site = ? AND account = ? AND place = ?").run(row.agentId, row.site, row.account, row.place);
  }
}
