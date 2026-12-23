/**
 * One agent's sign-in at a site, or a file of its private folder, given to another as a copy (`agent_copy`, and the
 * Sign-ins on the Secrets page). A private folder stays closed to every other agent: what is copied is read as the agent
 * that has it and written as the one that gets it (`copyBetween`), and each has its own from then on.
 *
 * A sign-in is written down once a person has made it: the site, the account, and where in the agent's folder it is. An
 * agent that lacks one finds here who has it. A person's yes to a copy lasts for that sign-in: when somebody signs in
 * there again at any agent of those, the others get the new one with no question (`keep`). The yes is kept in the
 * daemon's own database, which no agent writes.
 *
 * A browser has its profile to itself while it is open: read then, a copy is of a half-written one, and written over, it
 * is lost when the browser closes. So a copy waits until the browser on either side is closed, however long that is.
 */

import { copyBetween, kindAt, kindsAt, namesAt, processesSaying, removeAsAgent, runCommand, type AgentPlace, type PlaceKind } from "@nouride/runtime";
import { privateWorkspace, type AgentRegistry } from "@nouride/persona";
import { createKeyedLock } from "@nouride/queue";
import { contained, createLogger, isOpenAgent } from "@nouride/shared";
import type { AuditPort } from "@/commons/audit.store.ts";
import { accountOf, holdsLogins, KEPT_LOGINS, overlaps, placeIn, privatePathOf, runsByItself, sameAccount, sameSite, signInFiles, siteOf } from "./copy-places.ts";
import { fileAsked, FILES_APART, forWhom, notCopiedSaid, replacedSaid, signInAsked, signInMeans, signInNamed, type CopyParties } from "./copy-words.ts";
import type { SignIn, SignInRows } from "./sign-ins.store.ts";

const log = createLogger("setup.agent-copies");

/** How long a copy somebody waits on gives an open browser to close before it is left for later. */
const CLOSES_WITHIN_MS = 20_000;
/** How often a browser that is waited for is looked at: by the call that waits, and by what is left for later. */
const LOOK_MS = 500;
const LATER_MS = 30_000;
/** Where the browser skill's image has every profile: whose it is, only the lock in the profile says. */
const IN_IMAGE = "/profile";

/** What an agent asks to have copied: a sign-in by its site and account, or a place in a private folder. */
export type CopyThing = { site: string; account: string } | { path: string };
export interface CopyWant {
  by: string;
  thing: CopyThing;
  /** The agent whose it is; left out, whoever has it. */
  from?: string;
  /** The agents that get it; none named, the one that asks. */
  to: readonly string[];
}

/** One agent that gets a copy: where, and what it has there now. */
interface Receiver {
  agentId: string;
  place: string;
  there: boolean;
  had: SignIn | null;
}

/** A copy as it would be made, and what a person is asked before it. */
export interface CopyPlan {
  from: { agentId: string; place: string; signIn: SignIn | null };
  to: Receiver[];
  /** The whole question; null where a person has allowed this very sign-in to each of them already. */
  question: string | null;
  /** How the question may open, whichever agent it is copied from: a no to one of these is a no to all of them. */
  openings: string[];
}

export type Refused = { refused: string };

/** What came of a copy for one agent. `waiting`: allowed, and made once the browser of `on` is closed. */
export type Brought = { agentId: string; place: string } & ({ state: "given" } | { state: "waiting"; on: string } | { state: "failed"; why: string });

export interface AgentCopiesDeps {
  registry: Pick<AgentRegistry, "get" | "enabled">;
  signIns: SignInRows;
  workspaceDir: string;
  audit: Pick<AuditPort, "record">;
  /** The browsers open on this machine, by the profile each names. */
  browsers?: () => { pid: number; value: string }[];
  now?: () => number;
  /** How long a call waits for a browser to close. */
  closesWithinMs?: number;
}

const keyOf = (row: Pick<SignIn, "agentId" | "site" | "account">) => `${row.agentId}\u0000${row.site}\u0000${row.account}`;

export class AgentCopies {
  /** One copy of a sign-in at a time: two would write one place. */
  private readonly lock = createKeyedLock();
  /** Copies allowed and not made yet, for an open browser: looked at again while there are any. */
  private readonly later = new Set<string>();

  constructor(private readonly deps: AgentCopiesDeps) {}

  /** What was allowed and had not been copied when the daemon stopped is taken up again, with what is left for later. */
  start(): ReturnType<typeof setInterval> {
    for (const row of this.deps.signIns.all()) if (row.signedInAt === 0) this.later.add(keyOf(row));
    return setInterval(contained(log, "could not look whether a sign-in can be copied now", () => this.lookAgain()), LATER_MS);
  }

  nameOf(agentId: string): string {
    return this.deps.registry.get(agentId)?.config.displayName ?? agentId;
  }

  /** An agent by its id or the name people call it, where it may give or be given a copy. */
  private agentNamed(given: string): { id: string } | Refused {
    const said = given.trim().replace(/^@/, "").toLowerCase();
    const agent = this.deps.registry.enabled().find((one) => one.config.id === said) ?? this.deps.registry.enabled().find((one) => one.config.displayName.toLowerCase() === said);
    if (!agent) return { refused: `There is no agent called "${given}".` };
    // Strangers steer it: nothing of another agent's goes to it, and nothing of its own to another.
    if (isOpenAgent(agent)) return { refused: `${agent.config.displayName} is open to everyone, so nothing is copied to it or from it.` };
    return { id: agent.config.id };
  }

  private at(agentId: string, place: string): AgentPlace {
    return { agent: agentId, under: privateWorkspace(this.deps.workspaceDir, agentId), path: place };
  }

  /** The sign-ins there are to `site` as `account`, the newest first. */
  private of(site: string, account: string): SignIn[] {
    return this.deps.signIns
      .all()
      .filter((row) => row.site === site && row.account === account)
      .sort((a, b) => b.signedInAt - a.signedInAt);
  }

  /** An account by the name it is written down by at that site, whoever wrote it: one name for all is what a yes and a renewal go by. */
  private accountAt(site: string, given: string): string | null {
    const account = accountOf(given);
    return account && (this.deps.signIns.all().find((row) => row.site === site && sameAccount(row.account, account))?.account ?? account);
  }

  /** The copy asked for as it would be made, and its question; or why there is none to ask. */
  async plan(want: CopyWant): Promise<CopyPlan | Refused> {
    const to: string[] = [];
    for (const given of want.to.length > 0 ? want.to : [want.by]) {
      const agent = this.agentNamed(given);
      if ("refused" in agent) return agent;
      if (!to.includes(agent.id)) to.push(agent.id);
    }
    const from = want.from === undefined ? null : this.agentNamed(want.from);
    if (from && "refused" in from) return from;
    return "path" in want.thing ? await this.planFile(want.thing.path, want.by, from?.id, to) : await this.planSignIn(want.thing, want.by, from?.id, to);
  }

  private async planSignIn(thing: { site: string; account: string }, by: string, named: string | undefined, to: string[]): Promise<CopyPlan | Refused> {
    const site = siteOf(thing.site);
    if (!site) return { refused: "`site` is the site's address or host name, like x.com." };
    const account = this.accountAt(site, thing.account);
    if (!account) return { refused: "`account` is the account as a person knows it, on one line: a handle or an address." };
    const rows = this.of(site, account);
    // Its own where it gives, whoever signed in last where it asks.
    const giver = named ?? (to.includes(by) ? undefined : by);
    const having = rows.filter((row) => row.signedInAt > 0 && !to.includes(row.agentId) && (giver === undefined || row.agentId === giver));
    let from: SignIn | undefined;
    let kind: PlaceKind = "missing";
    for (const row of having) {
      kind = await kindAt(this.at(row.agentId, row.place));
      if (kind === "file" || kind === "folder") {
        from = row;
        break;
      }
    }
    if (!from) {
      const whose = giver === undefined ? "No other agent has a" : giver === by ? "You have no" : `${this.nameOf(giver)} has no`;
      return { refused: `${whose} ${signInNamed(site, account)} written down. \`sign_ins\` says which there are.` };
    }
    if (from.agentId !== by && !to.includes(by)) return { refused: "Ask for a copy for yourself, or give what is yours: what another agent has is given by it, or asked for by the one that needs it." };

    const receivers: Receiver[] = [];
    for (const agentId of to) {
      const had = rows.find((row) => row.agentId === agentId) ?? null;
      // Its own place for that account, where the same kind of thing is or nothing: its own scripts name it.
      const own = had ? await kindAt(this.at(agentId, had.place)) : null;
      const place = had && (own === "missing" || own === kind) ? had.place : from.place;
      const there = had && place === had.place ? own! : await kindAt(this.at(agentId, place));
      if (there !== "missing" && there !== kind) return { refused: `${this.nameOf(agentId)} has something else at ${place} in its private folder, so nothing is copied there: it moves that away first.` };
      receivers.push({ agentId, place, there: there !== "missing", had });
    }
    const parties = this.parties(by, from.agentId, to);
    const openings = [...new Set([from, ...rows])].filter((row) => !to.includes(row.agentId)).map((row) => signInAsked({ ...parties, giver: this.nameOf(row.agentId) }, site, account));
    const allowed = from.shared && receivers.every((one) => one.had?.shared === true);
    // Its own sign-in there, or a file or folder no sign-in is written down for. One allowed before is only brought up to date.
    const over = receivers.filter((one) => one.there && one.had?.shared !== true);
    const names = (those: Receiver[]) => those.map((one) => this.nameOf(one.agentId));
    const question = [
      `${openings[0]!}${forWhom(parties)}`,
      signInMeans(parties.receivers, from.place.startsWith("browser/")),
      ...replacedSaid(names(over.filter((one) => one.had !== null)), names(over.filter((one) => one.had === null)), from.place),
    ].join(" ");
    return { from: { agentId: from.agentId, place: from.place, signIn: from }, to: receivers, question: allowed ? null : question, openings };
  }

  private async planFile(given: string, by: string, named: string | undefined, to: string[]): Promise<CopyPlan | Refused> {
    const whole = privatePathOf(this.deps.workspaceDir, given.trim());
    const giver = named ?? whole?.agentId ?? (to.includes(by) ? undefined : by);
    if (giver === undefined) return { refused: "`from` says whose private folder it is in: the agent's id." };
    const agent = this.agentNamed(giver);
    if ("refused" in agent) return agent;
    if (agent.id !== by && !to.includes(by)) return { refused: "Ask for a copy for yourself, or give what is yours." };
    if (to.includes(agent.id)) return { refused: `It is ${agent.id === by ? "your" : `${this.nameOf(agent.id)}'s`} own already.` };
    const place = whole && whole.agentId !== agent.id ? null : placeIn(this.deps.workspaceDir, agent.id, given);
    if (!place) return { refused: `"${given}" is no path in ${agent.id === by ? "your" : `${this.nameOf(agent.id)}'s`} private folder.` };
    if (runsByItself(place)) return { refused: `${place} is what runs or is read as ${this.nameOf(agent.id)}, so no other agent is given a copy.` };
    const signIn = this.deps.signIns.all().find((row) => row.agentId === agent.id && overlaps(row.place, place));
    if (signIn) return { refused: `That is a ${signInNamed(signIn.site, signIn.account)}: ask for it by \`site\` and \`account\`.` };
    if (holdsLogins(place)) return { refused: `Sign-ins are kept there: ask for one by \`site\` and \`account\`. Where it is not written down yet, ${agent.id === by ? "write yours down" : `${this.nameOf(agent.id)} writes it down`} first with \`keep_sign_in\`.` };

    const kind = await kindAt(this.at(agent.id, place));
    if (kind !== "file" && kind !== "folder") return { refused: `There is no file or folder at ${place} in ${agent.id === by ? "your" : `${this.nameOf(agent.id)}'s`} private folder.` };
    const receivers: Receiver[] = [];
    for (const agentId of to) {
      const there = await kindAt(this.at(agentId, place));
      if (there !== "missing" && there !== kind) return { refused: `${this.nameOf(agentId)} has something else at ${place} in its private folder, so nothing is copied there.` };
      receivers.push({ agentId, place, there: there !== "missing", had: null });
    }
    const parties = this.parties(by, agent.id, to);
    const opening = fileAsked(parties, place);
    const over = receivers.filter((one) => one.there).map((one) => this.nameOf(one.agentId));
    return { from: { agentId: agent.id, place, signIn: null }, to: receivers, question: [`${opening}${forWhom(parties)}`, FILES_APART, ...replacedSaid([], over, place)].join(" "), openings: [opening] };
  }

  private parties(by: string, giver: string, to: readonly string[]): CopyParties {
    return { asks: this.nameOf(by), giver: this.nameOf(giver), receivers: to.map((id) => this.nameOf(id)) };
  }

  /** The copies of a plan, made: `approval`, the yes it was made on, where one was asked for. */
  async give(plan: CopyPlan, by: string, approval?: string): Promise<Brought[]> {
    const { signIn } = plan.from;
    // What a yes allowed is kept before anything is copied, so that a restart half-way goes on with it. The giver's as it
    // stands now: one taken away since is not put back.
    const giving = signIn && this.of(signIn.site, signIn.account).find((row) => row.agentId === signIn.agentId);
    if (giving) this.deps.signIns.save({ ...giving, shared: true });
    return await Promise.all(
      plan.to.map(async (one): Promise<Brought> => {
        const details = { from: plan.from.agentId, to: one.agentId, ...(approval ? { approval } : {}) };
        if (!signIn) {
          const copied = await copyBetween({ from: this.at(plan.from.agentId, plan.from.place), to: this.at(one.agentId, one.place), replace: one.there });
          this.deps.audit.record({ action: "why" in copied ? "agent_copy_failed" : "agent_copy", agentId: by, actor: `agent:${by}`, details: { ...details, path: plan.from.place, ...("why" in copied ? { why: copied.why } : { files: copied.files, bytes: copied.bytes }) } });
          return { agentId: one.agentId, place: one.place, ...("why" in copied ? { state: "failed", why: notCopiedSaid(copied) } : { state: "given" }) };
        }
        const { site, account } = signIn;
        const row: SignIn = { agentId: one.agentId, site, account, place: one.place, signedInAt: 0, shared: true, givenBy: signIn.agentId };
        this.deps.signIns.save(row);
        this.deps.audit.record({ action: "sign_in_given", agentId: by, actor: `agent:${by}`, details: { ...details, site, account } });
        const brought = await this.bring(row, this.deps.closesWithinMs ?? CLOSES_WITHIN_MS);
        // Not made, and nothing to wait for: it has what it had before.
        if (brought.state === "failed") {
          if (one.had) this.deps.signIns.save(one.had);
          else this.deps.signIns.forget(row);
        }
        return brought;
      }),
    );
  }

  /**
   * A sign-in a person has just made or made again, written down where its agent keeps it. The agents a person allowed
   * it to get the new one: what came of each. `canGive`: there is another agent it could be given to.
   */
  async keep(by: string, thing: { site: string; account: string }, path: string): Promise<{ site: string; account: string; place: string; again: boolean; canGive: boolean; others: Brought[] } | Refused> {
    const site = siteOf(thing.site);
    if (!site) return { refused: "`site` is the site's address or host name, like x.com." };
    const account = this.accountAt(site, thing.account);
    const place = placeIn(this.deps.workspaceDir, by, path);
    if (!account) return { refused: "`account` is the account as a person knows it, on one line: a handle or an address." };
    if (!place) return { refused: "`path` is where the sign-in is kept, in your own private folder: the browser's profile, or the saved login." };
    if (runsByItself(place)) return { refused: `${place} is what runs or is read as you, so it is not written down as a sign-in others may have.` };
    const kind = await kindAt(this.at(by, place));
    if (kind !== "file" && kind !== "folder") return { refused: `There is nothing at ${place} in your private folder.` };
    const other = this.deps.signIns.all().find((row) => row.agentId === by && row.site === site && row.place === place && row.account !== account);
    if (other) {
      return { refused: `${place} is written down as your sign-in to ${site} as ${other.account}. Where it is that account, write it down by that name: the agents allowed it get the new one. Another account has signed that one out there, since a browser holds one account of a site: rename the folder for the new one, and write it down there.` };
    }
    if (await this.openOn([this.at(by, place)], this.deps.closesWithinMs ?? CLOSES_WITHIN_MS)) return { refused: `A browser has ${place} open: close it, which is what writes the sign-in into it, and write it down then.` };

    const rows = this.deps.signIns.all();
    const own = rows.find((row) => row.agentId === by && row.site === site && row.account === account);
    const shared = own?.shared ?? false;
    this.deps.signIns.save({ agentId: by, site, account, place, signedInAt: (this.deps.now ?? Date.now)(), shared, givenBy: null });
    this.later.delete(keyOf({ agentId: by, site, account }));
    this.deps.audit.record({ action: "sign_in_kept", agentId: by, actor: `agent:${by}`, details: { site, account, again: own !== undefined } });
    const allowed = shared ? rows.filter((row) => row.site === site && row.account === account && row.shared && row.agentId !== by) : [];
    const there = await kindsAt(allowed.map((row) => this.at(row.agentId, row.place)));
    // One that had it and has deleted it, as an agent told to forget an account does, is not given it again.
    const others = allowed.filter((row, index) => {
      const deleted = row.signedInAt > 0 && there[index] === "missing";
      if (deleted) this.deps.signIns.forget(row);
      return !deleted;
    });
    // What they have is from before it from now on, whenever the new one reaches them.
    for (const row of others) this.deps.signIns.save({ ...row, signedInAt: 0, givenBy: by });
    const canGive = this.deps.registry.enabled().some((agent) => agent.config.id !== by && !isOpenAgent(agent));
    return { site, account, place, again: own !== undefined, canGive, others: await Promise.all(others.map((row) => this.bring(row, 0))) };
  }

  /**
   * The sign-ins there are, and where the agent's own are: to `site` alone where one is named and there is any. What it
   * was allowed and had not got yet is copied first where it can be now. `unwritten`, where nobody has that site written
   * down: the agents that keep a login no sign-in is written down for, one made before any was, say. No name of theirs is
   * read out: each is asked.
   */
  async signIns(by: string, site?: string): Promise<{ rows: SignIn[]; atSite: boolean; brought: Brought[]; unwritten: string[] } | Refused> {
    const host = site === undefined ? null : siteOf(site);
    if (site !== undefined && !host) return { refused: "`site` is the site's address or host name, like x.com." };
    const pending = this.deps.signIns.all().filter((row) => row.agentId === by && row.signedInAt === 0 && (!host || sameSite(row.site, host)));
    const brought = await Promise.all(pending.map((row) => this.bring(row, 0)));
    const rows = await this.standing();
    const there = host ? rows.filter((row) => sameSite(row.site, host)) : [];
    return { rows: there.length > 0 ? there : rows, atSite: there.length > 0, brought, unwritten: host && there.length === 0 ? await this.unwritten(by) : [] };
  }

  /** The other agents that keep a browser's login no sign-in is written down for. */
  private async unwritten(by: string): Promise<string[]> {
    const rows = this.deps.signIns.all();
    const agents = this.deps.registry.enabled().filter((agent) => agent.config.id !== by && !isOpenAgent(agent)).map((agent) => agent.config.id);
    const kept = await Promise.all(
      agents.map(async (id) => {
        const names = await Promise.all(KEPT_LOGINS.map(async (folder) => (await namesAt(this.at(id, folder))).filter((name) => !name.startsWith(".")).map((name) => `${folder}/${name}`)));
        return names.flat().some((place) => !rows.some((row) => row.agentId === id && overlaps(row.place, place)));
      }),
    );
    return agents.filter((_, index) => kept[index]);
  }

  /** The sign-ins that stand: written down and still in their agent's folder, or on their way there. */
  async standing(): Promise<SignIn[]> {
    const rows = this.deps.signIns.all().filter((row) => this.deps.registry.get(row.agentId));
    const there = await kindsAt(rows.map((row) => this.at(row.agentId, row.place)));
    return rows.filter((row, index) => row.signedInAt === 0 || there[index] !== "missing");
  }

  /**
   * An agent's sign-in taken away: its browser on it ended, what it has of it deleted, and the yes with it. Every other
   * sign-in it keeps in that same place went with it, and is not said to be there any more.
   */
  async remove(input: { agentId: string; site: string; account: string; actor: string }): Promise<{ ok: true } | { ok: false; why: "none" | "left"; error: string }> {
    return await this.lock.run(`${input.site}\u0000${input.account}`, async () => {
      const row = this.of(input.site, input.account).find((one) => one.agentId === input.agentId);
      if (!row) return { ok: false, why: "none", error: `${this.nameOf(input.agentId)} has no ${signInNamed(input.site, input.account)}.` };
      const at = this.at(row.agentId, row.place);
      await this.end(at);
      // What would not go is looked at, whatever the reason was.
      await removeAsAgent(at.agent, `${at.under}/${at.path}`).catch((err: unknown) => log.warn("a sign-in could not be deleted", { agent: at.agent, error: String(err) }));
      if ((await kindAt(at)) !== "missing") return { ok: false, why: "left", error: `Not all of ${row.place} in ${this.nameOf(row.agentId)}'s private folder could be deleted, so it is still listed.` };
      for (const one of this.deps.signIns.all()) {
        if (one.agentId !== row.agentId || one.place !== row.place) continue;
        this.deps.signIns.forget(one);
        this.later.delete(keyOf(one));
        this.deps.audit.record({ action: "sign_in_removed", agentId: one.agentId, actor: input.actor, details: { site: one.site, account: one.account } });
      }
      return { ok: true };
    });
  }

  /**
   * The copy an agent was allowed, made from the sign-in it was allowed a copy of, or from the newest there is where
   * that one has gone. Left for later where a browser is open on either of them for longer than `waitMs`.
   */
  private async bring(row: SignIn, waitMs: number): Promise<Brought> {
    return await this.lock.run(`${row.site}\u0000${row.account}`, async (): Promise<Brought> => {
      const about = { agentId: row.agentId, place: row.place };
      try {
        const having = this.of(row.site, row.account);
        const mine = having.find((one) => one.agentId === row.agentId);
        // Taken away, or come since: another call brought it.
        if (!mine) return { ...about, state: "failed", why: "it was taken away meanwhile" };
        if (mine.signedInAt > 0) return { ...about, state: "given" };
        const ready = having.filter((one) => one.shared && one.signedInAt > 0);
        const from = ready.find((one) => one.agentId === mine.givenBy) ?? ready[0];
        if (!from) return { ...about, state: "failed", why: "no agent has it any more" };
        const places = [this.at(from.agentId, from.place), this.at(mine.agentId, mine.place)] as const;
        const on = await this.openOn(places, waitMs);
        if (on) {
          this.later.add(keyOf(mine));
          return { ...about, state: "waiting", on };
        }
        this.later.delete(keyOf(mine));
        const copied = await copyBetween({ from: places[0], to: places[1], pick: signInFiles, replace: true });
        if ("why" in copied) {
          log.warn("a sign-in was not copied", { from: from.agentId, to: mine.agentId, site: row.site, why: copied.why, file: copied.file });
          return { ...about, state: "failed", why: notCopiedSaid(copied) };
        }
        this.deps.signIns.save({ ...mine, signedInAt: from.signedInAt, givenBy: from.agentId });
        this.deps.audit.record({ action: "sign_in_copied", agentId: mine.agentId, actor: "daemon", details: { from: from.agentId, site: row.site, account: row.account, files: copied.files, bytes: copied.bytes } });
        return { ...about, state: "given" };
      } catch (err) {
        log.warn("a sign-in could not be copied", { to: row.agentId, site: row.site, error: String(err) });
        return { ...about, state: "failed", why: "it could not be copied just now" };
      }
    });
  }

  /** What was left for later, tried again. One that fails for another reason waits for its agent to ask. */
  async lookAgain(): Promise<void> {
    if (this.later.size === 0) return;
    const rows = new Map(this.deps.signIns.all().map((row) => [keyOf(row), row]));
    for (const key of [...this.later]) {
      const row = rows.get(key);
      if (!row || (await this.bring(row, 0)).state !== "waiting") this.later.delete(key);
    }
  }

  /** The agent whose browser has one of these places open, given `waitMs` to close; null once none has. */
  private async openOn(places: readonly AgentPlace[], waitMs: number): Promise<string | null> {
    const until = Date.now() + waitMs;
    for (;;) {
      let open: string | null = null;
      for (const place of places) if (!open && (await this.browsersOn(place)).length > 0) open = place.agent;
      if (!open || Date.now() >= until) return open;
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    }
  }

  /** The processes of a browser that has a place open: named by its path, whole or from the folder it was started in. */
  private async browsersOn(place: AgentPlace): Promise<number[]> {
    const profile = `${place.under}/${place.path}`;
    const open = (this.deps.browsers ?? (() => processesSaying("--user-data-dir")))();
    const named = open.filter(({ value }) => value === profile || (value !== "" && !value.startsWith("/") && profile.endsWith(`/${value.replace(/^\.\//, "")}`)));
    if (named.length > 0) return named.map((one) => one.pid);
    const imaged = open.filter(({ value }) => value === IN_IMAGE);
    return imaged.length > 0 && (await kindAt({ ...place, path: `${place.path}/SingletonLock` })) === "other" ? imaged.map((one) => one.pid) : [];
  }

  /** The browser an agent has open on a place, ended as that agent: asked to close, then stopped. */
  private async end(place: AgentPlace): Promise<void> {
    for (const signal of ["-TERM", "-KILL"]) {
      const pids = await this.browsersOn(place);
      if (pids.length === 0) return;
      await runCommand(["sh", "-c", 'kill "$@" 2>/dev/null; true', "sh", signal, ...pids.map(String)], { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: 10_000, maxOutputBytes: 1024, agent: place.agent });
      await this.openOn([place], signal === "-TERM" ? 5_000 : 1_000);
    }
  }
}
