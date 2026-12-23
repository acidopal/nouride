/**
 * What a person's yes to a copy allowed, read from the sign-ins written down (`sign-ins.store.ts`), and written there:
 * which are one, which are together in a browser, which of them a yes joined, and what of an agent's would be gone.
 *
 * A yes joins the agents it names in a circle, for each sign-in in that browser. When somebody signs in again at one of
 * them, the others get the new one with no question (`newer`), and nobody else does. A browser goes with all it is
 * signed in to, so that is only where each of those was allowed to the other agent, and where none of that agent's own
 * would be gone or older for it (`inTheWay`): both are asked for by name.
 */

import { accountOf, sameAccount } from "./copy-places.ts";
import type { SignIn, SignInRows } from "./sign-ins.store.ts";

/** One sign-in at one place. */
export type Named = Pick<SignIn, "agentId" | "site" | "account" | "place">;
export const keyOf = (row: Named) => `${row.agentId}\u0000${row.site}\u0000${row.account}\u0000${row.place}`;
/** Whether one sign-in is the other's, by a yes that joined the two. */
export const joined = (a: SignIn, b: SignIn) => a.site === b.site && a.account === b.account && a.circle > 0 && a.circle === b.circle;

export class SignInCircles {
  constructor(private readonly rows: SignInRows) {}

  /** The sign-ins there are to `site` as `account`, the newest first. */
  of(site: string, account: string): SignIn[] {
    return this.rows
      .all()
      .filter((row) => row.site === site && row.account === account)
      .sort((a, b) => b.signedInAt - a.signedInAt);
  }

  /** The sign-ins written down in the one browser, or the one file, that an agent keeps at a place: they go together. */
  inOne({ agentId, place }: Pick<SignIn, "agentId" | "place">): SignIn[] {
    return this.rows.all().filter((row) => row.agentId === agentId && row.place === place);
  }

  /** Those of its circle from after each its agent has, the newest first: what that is brought up to with nobody asked. */
  newer(row: SignIn): SignIn[] {
    const circle = this.of(row.site, row.account).filter((one) => joined(one, row));
    const has = Math.max(row.signedInAt, ...circle.filter((one) => one.agentId === row.agentId).map((one) => one.signedInAt));
    return circle.filter((one) => one.agentId !== row.agentId && one.signedInAt > has);
  }

  /**
   * What stands in the way of a browser going to another agent with nobody asked: the sign-ins in it that the agent was
   * not allowed (`brings`), and those of its own at that place that would be gone, or older than they are (`takes`).
   */
  inTheWay(from: SignIn, to: Pick<SignIn, "agentId" | "place">): { brings: SignIn[]; takes: SignIn[] } {
    const its = this.inOne(from).filter((row) => row.signedInAt > 0);
    const theirs = this.rows.all().filter((row) => row.agentId === to.agentId);
    return {
      brings: its.filter((one) => !theirs.some((other) => joined(one, other))),
      takes: theirs.filter((one) => one.place === to.place && one.signedInAt > 0 && !its.some((other) => joined(one, other) && other.signedInAt >= one.signedInAt)),
    };
  }

  /** An account by the name it is written down by at that site, whoever wrote it: one name for all is what a yes and a renewal go by. */
  accountAt(site: string, given: string): string | null {
    const account = accountOf(given);
    return account && (this.rows.all().find((row) => row.site === site && sameAccount(row.account, account))?.account ?? account);
  }

  /**
   * What a yes allowed one agent, kept before anything is copied, so that a restart half-way goes on with it: all that
   * is written down in the giver's browser as it stands now, each joined to the giver's own. What those are in place of
   * comes back; null, with nothing changed, where the giver's own was taken away since the question.
   */
  allow(from: SignIn, { agentId, place }: Pick<SignIn, "agentId" | "place">): SignIn[] | null {
    const theirs = this.inOne(from).filter((row) => row.signedInAt > 0);
    if (!theirs.some((row) => keyOf(row) === keyOf(from))) return null;
    let last = Math.max(0, ...this.rows.all().map((row) => row.circle));
    const goes = theirs.map((row) => ({ ...row, circle: row.circle || ++last }));
    const had = this.inOne({ agentId, place });
    const gets = goes.map((row): SignIn => ({ ...row, agentId, place, signedInAt: 0, givenBy: from.agentId }));
    for (const row of had) this.rows.forget(row);
    for (const row of [...goes, ...gets]) this.rows.save(row);
    return had;
  }

  /** A copy that was not made leaves its agent what it had there, but for what was signed in to, or taken away, meanwhile. */
  putBack(at: Pick<SignIn, "agentId" | "place">, had: readonly SignIn[]): void {
    const now = this.inOne(at);
    if (now.length === 0) return;
    const made = new Set(now.filter((row) => row.signedInAt > 0).map(keyOf));
    for (const row of now) if (row.signedInAt === 0) this.rows.forget(row);
    for (const row of had) if (!made.has(keyOf(row))) this.rows.save(row);
  }
}
