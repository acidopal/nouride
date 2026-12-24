/**
 * The first copies of a sign-in that were allowed and are not made yet (`agent-copies.ts`), by where each is to land: a
 * browser goes whole, so one is one, whichever of the sign-ins in it is looked at first.
 *
 * What it knows of each: the agent's own sign-ins it is to take the place of, which are written down again where it is
 * never made, and whether its question said that what is there goes. A copy waits for as long as somebody has the
 * browser open, so this is kept over a restart: without it the agent's own were lost from the list, though the browser
 * they are in was still there.
 */

import type { SignIn } from "./sign-ins.store.ts";

type Where = Pick<SignIn, "agentId" | "place">;
export interface FirstCopy extends Where {
  had: SignIn[];
  over: boolean;
}

/** Where they are kept: a row of the daemon's own state (`firstCopiesState`). */
export interface FirstCopiesKept {
  load(): FirstCopy[];
  save(copies: readonly FirstCopy[]): void;
}

const at = ({ agentId, place }: Where) => `${agentId}\u0000${place}`;

export class FirstCopies {
  private readonly waiting: Map<string, FirstCopy>;

  /** `kept` absent: for as long as this process runs, in a test that restarts nothing. */
  constructor(private readonly kept?: FirstCopiesKept) {
    this.waiting = new Map((kept?.load() ?? []).map((one) => [at(one), one]));
  }

  get(where: Where): FirstCopy | undefined {
    return this.waiting.get(at(where));
  }

  /** One allowed. Allowed again while it waits, what its first question said holds, and what that took out is still what comes back. */
  allow({ agentId, place }: Where, had: readonly SignIn[], over: boolean): void {
    const waited = this.get({ agentId, place });
    this.waiting.set(at({ agentId, place }), { agentId, place, had: [...(waited?.had ?? []), ...had.filter((row) => row.signedInAt > 0)], over: over || waited?.over === true });
    this.save();
  }

  /** One made, or not to be made any more. */
  over(where: Where): void {
    if (this.waiting.delete(at(where))) this.save();
  }

  private save(): void {
    this.kept?.save([...this.waiting.values()]);
  }
}
