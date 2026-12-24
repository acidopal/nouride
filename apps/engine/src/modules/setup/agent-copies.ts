/**
 * One agent's sign-in at a site, or a file of its private folder, given to another as a copy (`agent_copy`, and the
 * Sign-ins on the Secrets page). A private folder stays closed to every other agent: what is copied is read as the agent
 * that has it and written as the one that gets it (`copyBetween`), and each has its own from then on.
 *
 * A sign-in is written down once a person has made it: the site, the account, and where in the agent's folder it is. An
 * agent that lacks one finds here who has it. A yes lasts: made again at one of the agents it named, the sign-in goes to
 * the others with no question (`keep`; which those are, and what may go so, is `sign-in-circles.ts`). It is kept in the
 * daemon's own database, which no agent writes. An agent open to strangers, or switched off, gets none and gives none,
 * whatever was allowed before.
 *
 * A copy waits until the browser on either side is closed, however long that is (`OpenBrowsers`).
 */

import { COPY_HOLDS, copyBetween, filesAt, kindAt, kindsAt, namesAt, removeAsAgent, type AgentPlace, type PlaceKind } from "@nouride/runtime";
import { privateWorkspace, type AgentRegistry } from "@nouride/persona";
import { createKeyedLock } from "@nouride/queue";
import { contained, createLogger, isOpenAgent } from "@nouride/shared";
import type { AuditPort } from "@/commons/audit.store.ts";
import { actsByItself, besides, holdsLogins, KEPT_LOGINS, landsAt, leftBehind, loginKind, overlaps, placeIn, privatePathOf, sameSite, saysPlainly, SIGN_IN_PARTS, signInFiles, siteOf } from "./copy-places.ts";
import { fileAsked, FILES_APART, forWhom, notCopiedSaid, replacedSaid, signInAsked, signInMeans, signInNamed, sitesNamed, writtenOver, type CopyParties } from "./copy-words.ts";
import { FirstCopies, type FirstCopiesKept } from "./first-copies.ts";
import { LOOK_MS, OpenBrowsers } from "./open-browsers.ts";
import { joined, keyOf, SignInCircles, type Named } from "./sign-in-circles.ts";
import { SignInWindows } from "./sign-in-windows.ts";
import type { SignIn, SignInRows } from "./sign-ins.store.ts";

const log = createLogger("setup.agent-copies");

/** How long a copy somebody waits on gives an open browser to close before it is left for later. */
const CLOSES_WITHIN_MS = 20_000;
/** How often what is left for later is looked at. */
const LATER_MS = 30_000;
const TAKEN_AWAY = "it was taken away meanwhile";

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

/** One agent that gets a copy: where, and whether something of its own is there now that goes with it, as the question says. */
interface Receiver {
  agentId: string;
  place: string;
  there: boolean;
}

/** A copy as it would be made, and what a person is asked before it. */
export interface CopyPlan {
  from: { agentId: string; place: string; signIn: SignIn | null };
  to: Receiver[];
  /** The whole question; null where a person has allowed this very copy to each of them already. */
  question: string | null;
  /** How the question may open, whichever agent it is copied from: a no to one of these is a no to all of them. */
  openings: string[];
  /** The sign-ins written down in the browsers it is about when it was asked: a yes is for these. */
  named: ReadonlySet<string>;
}

export type Refused = { refused: string };

/**
 * What came of a copy for one agent. `waiting`: allowed, and made once the browser of `on` is closed. `gone`: it has
 * deleted the one it had, and is not given it again. `left`: what of a folder stayed behind.
 */
export type Brought = { agentId: string; place: string } & ({ state: "given"; left?: string[] } | { state: "waiting"; on: string } | { state: "failed"; why: string } | { state: "gone" });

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
  /** What is known of a first copy that waits, kept over a restart. */
  firstCopies?: FirstCopiesKept;
}

export class AgentCopies {
  /** One copy, removal or change to what is allowed at a time: two would write one place, or one read what the other is writing. */
  private readonly lock = createKeyedLock();
  private readonly browsers: OpenBrowsers;
  private readonly circles: SignInCircles;
  /** The windows people sign in on again, closed with nothing written down. */
  readonly windows: SignInWindows;
  private readonly waitMs: number;
  /** Copies allowed and not made yet, for an open browser: looked at again while there are any. */
  private readonly later = new Set<string>();
  private readonly first: FirstCopies;

  constructor(private readonly deps: AgentCopiesDeps) {
    this.browsers = new OpenBrowsers(deps.browsers);
    this.circles = new SignInCircles(deps.signIns);
    this.windows = new SignInWindows({ signIns: deps.signIns, browsers: this.browsers, at: (id, place) => this.at(id, place), nameOf: (id) => this.nameOf(id) });
    this.first = new FirstCopies(deps.firstCopies);
    this.waitMs = deps.closesWithinMs ?? CLOSES_WITHIN_MS;
  }

  /** What was allowed and had not been copied when the daemon stopped is taken up again, with what is left for later. */
  start(): ReturnType<typeof setInterval> {
    for (const row of this.deps.signIns.all()) if (this.circles.newer(row).length > 0) this.later.add(keyOf(row));
    return setInterval(contained(log, "could not look whether a sign-in can be copied now", () => this.lookAgain()), LATER_MS);
  }

  nameOf(agentId: string): string {
    return this.deps.registry.get(agentId)?.config.displayName ?? agentId;
  }

  /** Why nothing is copied to an agent or from it, whatever was allowed; null where it may be. Strangers steer an open one. */
  private apart(agentId: string): string | null {
    const agent = this.deps.registry.enabled().find((one) => one.config.id === agentId);
    if (!agent) return "it is switched off";
    return isOpenAgent(agent) ? "it is open to everyone" : null;
  }

  /** An agent by its id or the name people call it, where it may give or be given a copy. */
  private agentNamed(given: string): { id: string } | Refused {
    const said = given.trim().replace(/^@/, "").toLowerCase();
    const agent = this.deps.registry.enabled().find((one) => one.config.id === said) ?? this.deps.registry.enabled().find((one) => one.config.displayName.toLowerCase() === said);
    if (!agent) return { refused: `There is no agent called "${given}".` };
    if (this.apart(agent.config.id)) return { refused: `${agent.config.displayName} is open to everyone, so nothing is copied to it or from it.` };
    return { id: agent.config.id };
  }

  private at(agentId: string, place: string): AgentPlace {
    return { agent: agentId, under: privateWorkspace(this.deps.workspaceDir, agentId), path: place };
  }

  /**
   * Where the sign-in kept at `from` lands at an agent: the first of its `own` places of that kind, so that what the
   * agent wrote goes on naming it; else by the giver's name for it, or the next one beside that where nothing is. What
   * nobody wrote down as a sign-in is not known for one, so nothing goes over it, nor over an own one where `over` is
   * not so. Null where every name is taken.
   */
  private async lands(agentId: string, from: string, own: readonly string[], over: boolean): Promise<{ place: string; there: boolean } | null> {
    const kind = loginKind(from);
    const mine = own.filter((place) => loginKind(place) === kind);
    const taken = this.deps.signIns.all().filter((row) => row.agentId === agentId).map((row) => row.place);
    const places = [...mine, ...besides(from).filter((place) => !taken.includes(place))];
    const stands = await kindsAt(places.map((place) => this.at(agentId, place)));
    const at = stands.findIndex((one, index) => one === "missing" || (over && index < mine.length && one === kind));
    return at < 0 ? null : { place: places[at]!, there: stands[at] !== "missing" };
  }

  /** What of a sign-in there is to copy at a place: a saved login, a browser somebody was signed in on, or nothing. */
  private async login(agentId: string, place: string): Promise<PlaceKind> {
    const kind = await kindAt(this.at(agentId, place));
    if (kind !== loginKind(place)) return "missing";
    if (kind !== "folder") return kind;
    const files = await filesAt(this.at(agentId, place));
    return "why" in files || signInFiles(files).length > 0 ? kind : "missing";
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
    const account = this.circles.accountAt(site, thing.account);
    if (!account) return { refused: "`account` is the account as a person knows it, on one line: a handle or an address." };
    const rows = this.circles.of(site, account);
    // Its own where it gives. Where it asks, one a person allowed it already, no older than its own; then whoever signed in last.
    const giver = named ?? (to.includes(by) ? undefined : by);
    const allowed = (row: SignIn) => rows.some((mine) => mine.agentId === by && joined(row, mine) && row.signedInAt >= mine.signedInAt);
    const having = rows.filter((row) => row.signedInAt > 0 && !to.includes(row.agentId) && (giver === undefined || row.agentId === giver) && !this.apart(row.agentId)).sort((a, b) => Number(allowed(b)) - Number(allowed(a)));
    let from: SignIn | undefined;
    for (const row of having) {
      if ((await this.login(row.agentId, row.place)) === "missing") continue;
      from = row;
      break;
    }
    if (!from) {
      const whose = giver === undefined ? "No other agent has a" : giver === by ? "You have no" : `${this.nameOf(giver)} has no`;
      return { refused: `${whose} ${signInNamed(site, account)} written down. \`sign_ins\` says which there are.` };
    }
    if (from.agentId !== by && !to.includes(by)) return { refused: "Ask for a copy for yourself, or give what is yours: what another agent has is given by it, or asked for by the one that needs it." };

    const receivers: (Receiver & { covered: boolean; had?: SignIn; loses: SignIn[] })[] = [];
    for (const agentId of to) {
      const its = rows.filter((row) => row.agentId === agentId);
      const lands = await this.lands(agentId, from.place, [...its.filter((row) => joined(row, from)), ...its].map((row) => row.place), true);
      if (!lands) return { refused: `${this.nameOf(agentId)} has something else at ${from.place} in its private folder, and at each name beside it: it moves one away first.` };
      const { brings, takes } = this.circles.inTheWay(from, { agentId, place: lands.place });
      receivers.push({
        agentId,
        ...lands,
        covered: brings.length === 0 && takes.length === 0,
        had: its.find((row) => row.place === lands.place),
        loses: takes.filter((row) => row.site !== site || row.account !== account),
      });
    }
    const parties = this.parties(by, from.agentId, to);
    const openings = [...new Set([from, ...rows])].filter((row) => !to.includes(row.agentId)).map((row) => signInAsked({ ...parties, giver: this.nameOf(row.agentId) }, site, account));
    // Its own sign-in there: one allowed before is only brought up to date.
    const over = receivers.filter((one) => one.there && !(one.had && joined(one.had, from)));
    const question = [
      `${openings[0]!}${forWhom(parties)}`,
      signInMeans(parties.receivers, this.circles.inOne(from).filter((row) => row.signedInAt > 0 && !(row.site === site && row.account === account))),
      ...replacedSaid(over.map((one) => this.nameOf(one.agentId)), receivers.filter((one) => one.there && one.loses.length > 0).map((one) => ({ name: this.nameOf(one.agentId), signIns: one.loses }))),
    ].join(" ");
    const asked = new Set([from, ...receivers].flatMap((one) => this.circles.inOne(one)).map(keyOf));
    return { from: { agentId: from.agentId, place: from.place, signIn: from }, to: receivers.map(({ agentId, place, there, had, loses }) => ({ agentId, place, there: there && ((had?.signedInAt ?? 0) > 0 || loses.length > 0) })), question: receivers.every((one) => one.covered) ? null : question, openings, named: asked };
  }

  private async planFile(given: string, by: string, named: string | undefined, to: string[]): Promise<CopyPlan | Refused> {
    const whole = privatePathOf(this.deps.workspaceDir, given.trim());
    const giver = named ?? whole?.agentId ?? (to.includes(by) ? undefined : by);
    if (giver === undefined) return { refused: "`from` says whose private folder it is in: the agent's id." };
    const agent = this.agentNamed(giver);
    if ("refused" in agent) return agent;
    if (agent.id !== by && !to.includes(by)) return { refused: "Ask for a copy for yourself, or give what is yours." };
    const whose = agent.id === by ? "your" : `${this.nameOf(agent.id)}'s`;
    if (to.includes(agent.id)) return { refused: `It is ${whose} own already.` };
    const place = whole && whole.agentId !== agent.id ? null : placeIn(this.deps.workspaceDir, agent.id, given);
    if (!place) return { refused: `"${given}" is no path in ${whose} private folder.` };
    if (!saysPlainly(place)) return { refused: "A question cannot show that path as it is: it is too long, or has a quote or a character that is not seen in it. Give it a plain name first." };
    if (actsByItself(place)) return { refused: `${place} would run or be obeyed by itself, or is hidden as a program's own settings and login are, so no other agent is given a copy.` };
    const signIn = this.deps.signIns.all().find((row) => row.agentId === agent.id && overlaps(row.place, place));
    if (signIn) return { refused: `That is a ${signInNamed(signIn.site, signIn.account)}: ask for it by \`site\` and \`account\`.` };
    if (holdsLogins(place)) return { refused: `Sign-ins are kept there: ask for one by \`site\` and \`account\`. Where it is not written down yet, ${agent.id === by ? "write yours down" : `${this.nameOf(agent.id)} writes it down`} first with \`keep_sign_in\`.` };

    const kind = await kindAt(this.at(agent.id, place));
    if (kind !== "file" && kind !== "folder") return { refused: `There is no file or folder at ${place} in ${whose} private folder.` };
    if (kind === "folder") {
      const files = await filesAt(this.at(agent.id, place));
      const none = "why" in files ? notCopiedSaid(files) : files.every(actsByItself) ? "there is nothing in it that may be" : files.length > COPY_HOLDS.files ? notCopiedSaid({ why: "too-many" }) : null;
      if (none) return { refused: `${place} cannot be copied: ${none}.` };
    }
    // Apart from what is the other's own: where its shell, its programs and its CLI look, nothing of another agent's lands.
    const lands = landsAt(agent.id, place);
    const receivers: Receiver[] = [];
    for (const agentId of to) {
      const there = await kindAt(this.at(agentId, lands));
      if (there !== "missing" && there !== kind) return { refused: `${this.nameOf(agentId)} has something else at ${lands} in its private folder, so nothing is copied there.` };
      receivers.push({ agentId, place: lands, there: there !== "missing" });
    }
    const parties = this.parties(by, agent.id, to);
    const opening = fileAsked(parties, kind, place);
    const over = receivers.filter((one) => one.there).map((one) => this.nameOf(one.agentId));
    return { from: { agentId: agent.id, place, signIn: null }, to: receivers, question: [`${opening}${forWhom(parties)}`, FILES_APART, ...writtenOver(over, lands)].join(" "), openings: [opening], named: new Set() };
  }

  private parties(by: string, giver: string, to: readonly string[]): CopyParties {
    return { asks: this.nameOf(by), giver: this.nameOf(giver), receivers: to.map((id) => this.nameOf(id)) };
  }

  /** The copies of a plan, made: `approval`, the yes it was made on, where one was asked for. */
  async give(plan: CopyPlan, by: string, approval?: string): Promise<Brought[]> {
    const { signIn } = plan.from;
    const details = (to: string) => ({ from: plan.from.agentId, to, ...(approval ? { approval } : {}) });
    if (!signIn) return await Promise.all(plan.to.map((one) => this.giveFile(plan, one, by, details(one.agentId))));
    const allowed = await this.lock.run("copy", async () => plan.to.map((one) => ({ one, why: this.allow(signIn, one, plan.named) })));
    return await Promise.all(
      allowed.map(async ({ one, why }): Promise<Brought> => {
        if (why) return { agentId: one.agentId, place: one.place, state: "failed", why };
        this.deps.audit.record({ action: "sign_in_given", agentId: by, actor: `agent:${by}`, details: { ...details(one.agentId), site: signIn.site, account: signIn.account } });
        return await this.bring({ ...signIn, agentId: one.agentId, place: one.place }, this.waitMs);
      }),
    );
  }

  /** A yes written down for one agent, for the sign-ins its question named and no other; or why nothing was. */
  private allow(from: SignIn, to: Receiver, named: ReadonlySet<string>): string | null {
    const since = [from, to].flatMap((one) => this.circles.inOne(one)).filter((row) => row.signedInAt > 0 && !named.has(keyOf(row)));
    if (since.length > 0) return `that browser is signed in to ${sitesNamed(since)} too since this was asked: ask again`;
    const had = this.circles.allow(from, to);
    if (!had) return TAKEN_AWAY;
    this.first.allow(to, had, to.there);
    return null;
  }

  /** A first copy that is not going to be made leaves its agent what it had there. One for an agent switched off waits for it to be back. */
  private giveUp(row: Named): void {
    const waits = this.circles.inOne(row).some((one) => keyOf(one) === keyOf(row) && one.signedInAt === 0);
    if (!waits || this.apart(row.agentId)) return;
    this.circles.putBack(row, this.first.get(row)?.had ?? []);
    this.first.over(row);
  }

  private async giveFile(plan: CopyPlan, one: Receiver, by: string, details: Record<string, string>): Promise<Brought> {
    let left: string[] = [];
    const pick = (files: string[]) => {
      left = leftBehind(files);
      return files.filter((file) => !actsByItself(file));
    };
    const copied = await copyBetween({ from: this.at(plan.from.agentId, plan.from.place), to: this.at(one.agentId, one.place), pick, replace: one.there });
    this.deps.audit.record({ action: "why" in copied ? "agent_copy_failed" : "agent_copy", agentId: by, actor: `agent:${by}`, details: { ...details, path: plan.from.place, ...("why" in copied ? { why: copied.why } : { files: copied.files, bytes: copied.bytes }) } });
    return { agentId: one.agentId, place: one.place, ...("why" in copied ? { state: "failed", why: notCopiedSaid(copied) } : { state: "given", ...(left.length > 0 ? { left } : {}) }) };
  }

  /**
   * A sign-in a person has just made or made again, written down where its agent keeps it. The agents joined to it by a
   * yes get the new one: what came of each. `canGive`: there is another agent it could be given to.
   */
  async keep(by: string, thing: { site: string; account: string }, path: string): Promise<{ site: string; account: string; place: string; again: boolean; canGive: boolean; others: Brought[] } | Refused> {
    const site = siteOf(thing.site);
    if (!site) return { refused: "`site` is the site's address or host name, like x.com." };
    const account = this.circles.accountAt(site, thing.account);
    const place = placeIn(this.deps.workspaceDir, by, path);
    if (!account) return { refused: "`account` is the account as a person knows it, on one line: a handle or an address." };
    if (!place) return { refused: "`path` is where the sign-in is kept, in your own private folder: the browser's profile, or the saved login." };
    // The question names a site and an account, so nothing but a sign-in is written down as one.
    if (!loginKind(place)) return { refused: `A sign-in others may have is a browser's whole profile, \`${KEPT_LOGINS[0]}/<name>\`, or a saved login, \`${KEPT_LOGINS[1]}/<name>\`, under a plain name: where ${place} is one, move it there, its browser closed, and write it down by that path.` };
    const kind = await this.login(by, place);
    if (kind !== "file" && kind !== "folder") return { refused: `There is no sign-in at ${place} in your private folder: a file there is a saved login, and a folder the profile of a browser that somebody signed in on and closed.` };
    const other = this.circles.inOne({ agentId: by, place }).find((row) => row.site === site && row.account !== account);
    if (other) {
      return { refused: `${place} is written down as your sign-in to ${site} as ${other.account}. Where it is that account, write it down by that name: the agents allowed it get the new one. Another account has signed that one out there, since a browser holds one account of a site: rename the folder for the new one, and write it down there.` };
    }
    if (await this.browsers.openOn([this.at(by, place)], this.waitMs)) return { refused: `A browser has ${place} open: close it, which is what writes the sign-in into it, and write it down then.` };

    const { row, again } = await this.lock.run("copy", async () => {
      // In a new place too it is the sign-in that was allowed: one made again goes where the last one did.
      const own = this.circles.of(site, account).filter((one) => one.agentId === by);
      const now: SignIn = { agentId: by, site, account, place, signedInAt: (this.deps.now ?? Date.now)(), circle: (own.find((one) => one.place === place && one.circle > 0) ?? own.find((one) => one.circle > 0))?.circle ?? 0, givenBy: null };
      // A copy on its way there is not needed any more, and takes the place of nothing.
      this.giveUp(now);
      this.deps.signIns.save(now);
      this.later.delete(keyOf(now));
      return { row: now, again: own.length > 0 };
    });
    this.deps.audit.record({ action: "sign_in_kept", agentId: by, actor: `agent:${by}`, details: { site, account, again } });
    await this.windows.written(by, place);
    const others = await Promise.all(this.circles.of(site, account).filter((one) => one.agentId !== by && joined(one, row)).map((one) => this.bring(one, 0)));
    return { site, account, place, again, canGive: this.deps.registry.enabled().some((agent) => agent.config.id !== by && !isOpenAgent(agent)), others: others.filter((one) => one.state !== "gone") };
  }

  /**
   * The sign-ins there are, and where the agent's own are: to `site` alone where one is named and there is any. A newer
   * one it was allowed and has not got yet is copied first where it can be now. `unwritten`, where nobody has that site
   * written down: the agents that keep a login no sign-in is written down for, one made before any was, say. No name of
   * theirs is read out: each is asked.
   */
  async signIns(by: string, site?: string): Promise<{ rows: SignIn[]; atSite: boolean; brought: Brought[]; unwritten: string[] } | Refused> {
    const host = site === undefined ? null : siteOf(site);
    if (site !== undefined && !host) return { refused: "`site` is the site's address or host name, like x.com." };
    const behind = this.deps.signIns.all().filter((row) => row.agentId === by && this.circles.newer(row).length > 0 && (!host || sameSite(row.site, host)));
    const brought = await Promise.all(behind.map((row) => this.bring(row, 0)));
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
   * An agent's sign-in taken away, from each place it has it: its browser there ended, what it has of it deleted, and
   * the yes with it. Every other sign-in it keeps in that same place went with it, and is not said to be there any more.
   */
  async remove(input: { agentId: string; site: string; account: string; actor: string }): Promise<{ ok: true } | { ok: false; why: "none" | "left"; error: string }> {
    return await this.lock.run("copy", async () => {
      const rows = this.circles.of(input.site, input.account).filter((one) => one.agentId === input.agentId);
      if (rows.length === 0) return { ok: false, why: "none", error: `${this.nameOf(input.agentId)} has no ${signInNamed(input.site, input.account)}.` };
      const left: string[] = [];
      for (const row of rows) {
        const at = this.at(row.agentId, row.place);
        await this.browsers.end(at);
        // What would not go is looked at, whatever the reason was.
        await removeAsAgent(at.agent, `${at.under}/${at.path}`).catch((err: unknown) => log.warn("a sign-in could not be deleted", { agent: at.agent, error: String(err) }));
        if ((await kindAt(at)) !== "missing") {
          left.push(row.place);
          continue;
        }
        for (const one of this.circles.inOne(row)) {
          this.deps.signIns.forget(one);
          this.later.delete(keyOf(one));
          this.first.over(one);
          this.deps.audit.record({ action: "sign_in_removed", agentId: one.agentId, actor: input.actor, details: { site: one.site, account: one.account } });
        }
      }
      if (left.length > 0) return { ok: false, why: "left", error: `Not all of ${left.join(" and ")} in ${this.nameOf(input.agentId)}'s private folder could be deleted, so it is still listed.` };
      return { ok: true };
    });
  }

  /** The newer sign-in an agent was allowed, copied to it. Left for later where a browser is open on it for longer than `waitMs`. */
  private async bring(row: Named, waitMs: number): Promise<Brought> {
    const until = Date.now() + waitMs;
    for (;;) {
      const tried = await this.lock.run("copy", async () => {
        const came = await this.tryToBring(row);
        if (came.state === "failed") this.giveUp(row);
        return came;
      });
      if (tried.state !== "waiting" || Date.now() >= until) return tried;
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    }
  }

  private async tryToBring(asked: Named): Promise<Brought> {
    const about = { agentId: asked.agentId, place: asked.place };
    this.later.delete(keyOf(asked));
    try {
      // As it stands now: taken away meanwhile, or brought by another call.
      const mine = this.deps.signIns.all().find((row) => keyOf(row) === keyOf(asked));
      if (!mine) return { ...about, state: "failed", why: TAKEN_AWAY };
      const closed = this.apart(mine.agentId);
      if (closed) {
        // Each yes was to an agent no stranger steers, and ends with that. One switched off gets the new one once it is back.
        if (isOpenAgent(this.deps.registry.get(mine.agentId))) {
          for (const row of this.deps.signIns.all().filter((one) => one.agentId === mine.agentId)) row.signedInAt === 0 ? this.deps.signIns.forget(row) : this.deps.signIns.save({ ...row, circle: 0 });
        }
        return { ...about, state: "failed", why: closed };
      }
      // An agent told to forget an account deletes its copy, and is not given it again.
      if (mine.signedInAt > 0 && (await kindAt(this.at(mine.agentId, mine.place))) === "missing") {
        for (const row of this.circles.inOne(mine)) this.deps.signIns.forget(row);
        return { ...about, state: "gone" };
      }
      // A first copy is of the one the question named, where it is still there.
      const newer = this.circles.newer(mine).sort((a, b) => (mine.signedInAt === 0 ? Number(b.agentId === mine.givenBy) - Number(a.agentId === mine.givenBy) : 0));
      if (newer.length === 0 && mine.signedInAt > 0) return { ...about, state: "given" };
      let why: string | null = null;
      for (const from of newer) {
        if (this.apart(from.agentId)) continue;
        if ((await this.login(from.agentId, from.place)) === "missing") {
          why ??= notCopiedSaid({ why: "missing" });
          continue;
        }
        // A first copy goes over what is there only where its question said so.
        const its = mine.signedInAt === 0 ? [mine] : [mine, ...this.circles.of(mine.site, mine.account).filter((row) => row.agentId === mine.agentId && joined(row, mine))];
        const lands = await this.lands(mine.agentId, from.place, its.map((row) => row.place), mine.signedInAt > 0 || this.first.get(mine)?.over === true);
        if (!lands) {
          why ??= `something else is at ${from.place}, and at each name beside it`;
          continue;
        }
        const { place } = lands;
        const { brings, takes } = this.circles.inTheWay(from, { agentId: mine.agentId, place });
        if (brings.length > 0 || takes.length > 0) {
          why ??= brings.length > 0 ? `that browser is signed in to ${sitesNamed(brings)} too, and nobody has allowed that yet: ask with \`copy\`` : `the browser it goes into is signed in to ${sitesNamed(takes)} too, and that would be gone: ask with \`copy\``;
          continue;
        }
        const to = this.at(mine.agentId, place);
        const places = [this.at(from.agentId, from.place), to] as const;
        const on = await this.browsers.openOn(places);
        if (on) {
          this.later.add(keyOf(mine));
          return { ...about, state: "waiting", on };
        }
        const gets = this.circles.inOne(from).filter((row) => row.signedInAt > 0).map((row): SignIn => ({ ...row, agentId: mine.agentId, place, givenBy: from.agentId }));
        const copied = await copyBetween({ from: places[0], to, pick: signInFiles, parts: SIGN_IN_PARTS, replace: true });
        if ("why" in copied) {
          log.warn("a sign-in was not copied", { from: from.agentId, to: mine.agentId, site: mine.site, why: copied.why, file: copied.file });
          why ??= notCopiedSaid(copied);
          if (copied.why === "missing") continue;
          break;
        }
        // One allowed with it that the giver has not got any more is not waited for.
        for (const row of this.circles.inOne(mine)) if (row.signedInAt === 0) this.deps.signIns.forget(row);
        this.first.over(mine);
        for (const row of gets) this.deps.signIns.save(row);
        this.deps.audit.record({ action: "sign_in_copied", agentId: mine.agentId, actor: "daemon", details: { from: from.agentId, site: mine.site, account: mine.account, files: copied.files, bytes: copied.bytes } });
        return { ...about, place, state: "given" };
      }
      return { ...about, state: "failed", why: why ?? "no agent has it any more" };
    } catch (err) {
      log.warn("a sign-in could not be copied", { to: asked.agentId, site: asked.site, error: String(err) });
      return { ...about, state: "failed", why: "it could not be copied just now" };
    }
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
}
