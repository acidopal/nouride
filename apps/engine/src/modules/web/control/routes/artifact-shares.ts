/**
 * An artifact's guest links, as its page on the dashboard makes and ends them:
 *
 *   GET  /artifacts/shares?agent=&path=                     what a link would carry, and the artifact's live links
 *   POST /artifacts/shares        { agent, path, days, password? }   a link made: the press is the person's yes
 *   POST /artifacts/shares/revoke { id }                    a link ended at once, its copy removed
 *   GET  /artifacts/shares/all                              every live link of the install, for an admin
 *
 * Who sees an artifact's links is who may open it (`artifact-place.ts`); making and revoking one takes a member's
 * account that may write, as every change here does. A link is made only where the install has a public address
 * (`public_url`): the link is that address and `/s/artifacts/<id>`, served by this daemon (`web/artifact-guest.ts`).
 * The copy and the row are `artifact-share.ts`'s. A link's id is the link: the audit names it by a hash.
 */

import { sha256Text } from "@nouride/runtime";
import type { ArtifactShared, ArtifactShareLink, ArtifactShares, ArtifactSharesAll } from "@nouride/wire";
import { atLeast } from "@/modules/users/auth.ts";
import { GUEST_PATH } from "@/modules/web/artifact-guest-page.ts";
import { publicBase } from "@/modules/web/links.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { jsonBody } from "../payloads.ts";
import { artifactPlace } from "../artifact-place.ts";
import { goesOf, SHARE_DAYS, type NotMade, type ShareRow } from "../artifact-share.store.ts";
import { titleOf } from "./artifact-agent.ts";
import { readPage } from "./artifacts.ts";

const refused = (plain: string) => ({ error: plain, plain });

/** Why the store made no link, in a person's words: what stands in the way, and what to do where there is something. */
function notMade(made: NotMade): string {
  switch (made.why) {
    case "days":
      return "A link lasts 1, 7 or 14 days.";
    case "page":
      return "This page cannot be shared: it is too large, or not there any more.";
    case "live":
      return `There are ${made.most} live links already. Revoke one first.`;
    case "each":
      return `This artifact has ${made.most} live links already. Revoke one first.`;
    case "files":
      return `This artifact has more than ${made.most} files: too many to share.`;
    case "large":
      return `This artifact is larger than ${made.most} MB: too large to share.`;
    case "all":
      return `The live links together would hold more than ${made.most} MB. Revoke one first.`;
    case "unread":
      return `${made.file} could not be read, so nothing was shared.`;
    case "secret":
      return `${made.file} holds a stored secret, so nothing was shared. Take it out of the artifact first.`;
  }
}
/**
 * A link's password is tried by whoever has the link, slowed and never locked: about 20,000 tries a day on one link.
 * Eight characters outlast any link's days at that pace; fewer could be found before it ends.
 */
const PASSWORD_LEAST = 8;
/** The name a link is given in a log or the audit: never the link itself. */
const named = (id: string) => sha256Text(id).slice(0, 12);

export function registerArtifactShareRoutes(control: ControlApp, deps: ControlDeps): void {
  const { shares } = deps;
  const base = () => publicBase(deps.ctx.config.dashboard);
  const linkOf = (row: ShareRow): ArtifactShareLink => ({
    id: row.id,
    url: `${base()}${GUEST_PATH}/${row.id}`,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    expiresAt: row.expiresAt,
    password: row.passwordHash !== null,
    opened: row.opened,
    lastOpenedAt: row.lastOpenedAt,
    files: row.fileCount,
    bytes: row.copyBytes,
  });
  const placeOf = (c: { get(key: "principal"): Parameters<typeof artifactPlace>[1] }, agent: unknown, path: unknown) => artifactPlace(deps, c.get("principal"), String(agent ?? ""), String(path ?? ""));

  control.get("/artifacts/shares", (c) => {
    const place = placeOf(c, c.req.query("agent"), c.req.query("path"));
    if (!place.ok) return c.json(refused(place.plain), place.status);
    return c.json({ publicUrl: base() || null, days: [...SHARE_DAYS], goes: goesOf(place), links: shares.liveOf(place.agent, place.path).map(linkOf) } satisfies ArtifactShares);
  });

  control.get("/artifacts/shares/all", (c) => {
    if (!atLeast(c.get("principal"), "admin")) return c.json(refused("Only an admin sees every link."), 403);
    return c.json({ links: shares.liveOf().map((row) => ({ ...linkOf(row), agent: row.agent, path: row.path, title: row.title })) } satisfies ArtifactSharesAll);
  });

  control.post("/artifacts/shares", async (c) => {
    const principal = c.get("principal");
    if (!atLeast(principal, "operator")) return c.json(refused("Sharing an artifact takes a member's account."), 403);
    const body = ((await jsonBody(c)) ?? {}) as Record<string, unknown>;
    const place = placeOf(c, body.agent, body.path);
    if (!place.ok) return c.json(refused(place.plain), place.status);
    if (!base()) return c.json(refused("This server has no public address yet, so a link would lead nowhere. Whoever runs the server can set one."), 409);
    const password = body.password === undefined || body.password === "" ? undefined : body.password;
    if (password !== undefined && (typeof password !== "string" || password.length < PASSWORD_LEAST || password.length > 200)) return c.json(refused("A password is 8 to 200 characters."), 422);
    const read = await readPage(place);
    if ("status" in read) return c.json(refused(read.plain), read.status);
    const title = titleOf(new TextDecoder("utf-8", { fatal: false }).decode(read.bytes)) ?? place.name;
    const by = principal.user?.username ?? principal.actor;
    const days = typeof body.days === "number" ? body.days : Number.NaN;
    const made = await shares.create({ place, title, days, by, known: deps.secrets.knownValues(), ...(password ? { password } : {}) });
    if (!made.ok) return c.json(refused(notMade(made)), made.status);
    deps.audit.record({ action: "artifact_shared", actor: principal.actor, details: { agent: place.agent, path: place.path, link: named(made.row.id), days, password: password !== undefined, files: made.row.fileCount, bytes: made.row.copyBytes } });
    return c.json({ ok: true, link: linkOf(made.row), note: "link made", plain: "The link is ready." } satisfies ArtifactShared);
  });

  control.post("/artifacts/shares/revoke", async (c) => {
    const principal = c.get("principal");
    if (!atLeast(principal, "operator")) return c.json(refused("Revoking a link takes a member's account."), 403);
    const body = ((await jsonBody(c)) ?? {}) as Record<string, unknown>;
    const row = typeof body.id === "string" ? shares.live(body.id) : null;
    // Whoever may open the artifact may end a link to it, its own file still there or not: an admin any page of an
    // agent, anyone else what is in the `artifacts` folder of an agent that is on.
    const may = row && (atLeast(principal, "admin") || (deps.registry.get(row.agent)?.config.enabled === true && row.path.startsWith("artifacts/")));
    if (!row || !may) return c.json(refused("That link is not there any more."), 404);
    shares.revoke(row.id, principal.user?.username ?? principal.actor);
    deps.audit.record({ action: "artifact_share_revoked", actor: principal.actor, details: { agent: row.agent, path: row.path, link: named(row.id) } });
    return c.json({ ok: true, link: null, note: "link revoked", plain: "The link is revoked. It opens nothing now." } satisfies ArtifactShared);
  });
}
