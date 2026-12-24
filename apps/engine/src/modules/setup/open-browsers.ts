/**
 * The browsers open on a profile in an agent's private folder, by the profile each names where it was started: what a
 * copy of a sign-in waits for (`agent-copies.ts`), and what is ended where one is taken away. A browser has its profile
 * to itself while it is open: read then, a copy is of a half-written one, and written over, it is lost when it closes.
 */

import { isAbsolute, kindAt, mayBeOwners, processesSaying, resolve, runCommand, type AgentPlace, type ProcessSaying } from "@nouride/runtime";

/** Where the browser skill's image has every profile: whose it is, only the lock in the profile says. */
const IN_IMAGE = "/profile";
/** How often one that is waited for is looked at. */
export const LOOK_MS = 500;

export class OpenBrowsers {
  /** `running`: the browsers on this machine, each by the profile it names. */
  constructor(private readonly running: () => ProcessSaying[] = () => processesSaying("--user-data-dir")) {}

  /** The agent whose browser has one of these places open, given `waitMs` to close; null once none has. */
  async openOn(places: readonly AgentPlace[], waitMs = 0): Promise<string | null> {
    const until = Date.now() + waitMs;
    for (;;) {
      let open: string | null = null;
      for (const place of places) if (!open && (await this.pidsOn(place)).length > 0) open = place.agent;
      if (!open || Date.now() >= until) return open;
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    }
  }

  /** The browser an agent has open on a place, ended as that agent: asked to close, then stopped. */
  async end(place: AgentPlace): Promise<void> {
    for (const signal of ["-TERM", "-KILL"]) {
      const pids = await this.pidsOn(place);
      if (pids.length === 0) return;
      await runCommand(["sh", "-c", 'kill "$@" 2>/dev/null; true', "sh", signal, ...pids.map(String)], { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: 10_000, maxOutputBytes: 1024, agent: place.agent });
      await this.openOn([place], signal === "-TERM" ? 5_000 : 1_000);
    }
  }

  /**
   * The processes of a browser that has a place open: named by its path, whole or from the folder it was started in.
   * Only of the user whose folder it is: any other can name any path, and would hold that agent's copies up by it.
   */
  private async pidsOn(place: AgentPlace): Promise<number[]> {
    const profile = resolve(`${place.under}/${place.path}`);
    const open = this.running().filter((one) => mayBeOwners(one, place.under));
    const named = open.filter(({ value }) => (isAbsolute(value) ? resolve(value) === profile : profile.endsWith(resolve("/", value))));
    if (named.length > 0) return named.map((one) => one.pid);
    const imaged = open.filter(({ value }) => resolve("/", value) === IN_IMAGE);
    return imaged.length > 0 && (await kindAt({ ...place, path: `${place.path}/SingletonLock` })) === "other" ? imaged.map((one) => one.pid) : [];
  }
}
