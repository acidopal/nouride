/**
 * A sign-in others share, made again by a person on the window its agent opened, and not written down after: the others
 * go on with the one that ended. Which account the window was signed in to only its agent has seen, on the page, so
 * nothing is copied by itself. The agent is told, once, after the turn that left it so (`pipeline/sign-in-wake.ts`).
 *
 * Walked with a small model, four times: told "done, signed in" it stopped the window's container, posted what it was
 * asked to and wrote nothing down. Said on that command's own result, it took the words for something a page had said,
 * and did right to; and a script of its own that opened the profile without the launcher was told nothing at all.
 *
 * The launcher (`virtual_browser.sh`) leaves a mark in the profile once a person can see the window. It is looked for
 * when a turn of an agent that shares a sign-in is over, whatever ran in it; that no browser has the profile open any
 * more says that the window is closed, however it was.
 */

import { kindsAt, removeAsAgent, type AgentPlace } from "@nouride/runtime";
import { createLogger } from "@nouride/shared";
import { loginKind } from "./copy-places.ts";
import { windowClosedSaid } from "./copy-words.ts";
import type { OpenBrowsers } from "./open-browsers.ts";
import { joined } from "./sign-in-circles.ts";
import type { SignInRows } from "./sign-ins.store.ts";

const log = createLogger("setup.sign-in-windows");

/** The mark, a file in the profile. */
export const WINDOW_OPENED = "window-opened";

export class SignInWindows {
  constructor(
    private readonly deps: {
      signIns: Pick<SignInRows, "all">;
      browsers: Pick<OpenBrowsers, "openOn">;
      at: (agentId: string, place: string) => AgentPlace;
      nameOf: (agentId: string) => string;
    },
  ) {}

  /** What an agent is told of the windows closed on a sign-in it shares since it was written down; null where there is none. Said once. */
  async left(agentId: string): Promise<string | null> {
    const rows = this.deps.signIns.all();
    const shared = rows.flatMap((mine) => {
      if (mine.agentId !== agentId || mine.signedInAt === 0 || loginKind(mine.place) !== "folder") return [];
      const others = rows.filter((row) => row.agentId !== agentId && joined(row, mine)).map((row) => this.deps.nameOf(row.agentId));
      return others.length > 0 ? [{ ...mine, others }] : [];
    });
    // Most agents share none, and no folder of theirs is looked at.
    if (shared.length === 0) return null;
    const marks = await kindsAt(shared.map((one) => this.markOf(agentId, one.place)));
    const closed: typeof shared = [];
    for (const one of shared.filter((_, index) => marks[index] === "file")) {
      if (!(await this.deps.browsers.openOn([this.deps.at(agentId, one.place)]))) closed.push(one);
    }
    for (const place of new Set(closed.map((one) => one.place))) await this.written(agentId, place);
    // One that would not go would be said after every turn.
    const still = await kindsAt(closed.map((one) => this.markOf(agentId, one.place)));
    const said = closed.filter((_, index) => still[index] === "missing");
    return said.length > 0 ? windowClosedSaid(said) : null;
  }

  /** The sign-in at a place is written down, or was asked about: its mark goes. */
  async written(agentId: string, place: string): Promise<void> {
    const { agent, under, path } = this.markOf(agentId, place);
    await removeAsAgent(agent, `${under}/${path}`).catch((err: unknown) => log.warn("a closed window's mark could not be deleted", { agent, error: String(err) }));
  }

  private markOf(agentId: string, place: string): AgentPlace {
    return this.deps.at(agentId, `${place}/${WINDOW_OPENED}`);
  }
}
