/**
 * A guest link to a copy of an artifact (`control/artifact-share.ts`, `control/routes/artifact-shares.ts`,
 * `web/artifact-guest.ts`): what goes into the copy and what refuses it, the copy unchanged when the artifact changes,
 * the link's end, its revoke, its password, the one same answer for a link that is not there, the copy's files asked
 * only with a visit that holds, the pages a guest gets and their policy, and who may make, see and end a link.
 *
 * Run with no helper, where the daemon reads an agent's files as `get --under` would (`readUnder`).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { eventually } from "../wait.ts";
import { hashPassword, openDatabase, type SqliteDb } from "@nouride/runtime";
import { migrate } from "@/db/index.ts";
import { GONE_PAGE, GUEST_PATH, shellPage } from "@/modules/web/artifact-guest-page.ts";
import { mountArtifactGuest } from "@/modules/web/artifact-guest.ts";
import { SecretStore } from "@nouride/secrets";
import { startShares } from "@/modules/web/control/artifact-share-start.ts";
import { ArtifactShareStore, holdsSecret, linkName, REVOKED_FOR_SECRET, SHARE_CAPS } from "@/modules/web/control/artifact-share.store.ts";
import { registerArtifactShareRoutes } from "@/modules/web/control/routes/artifact-shares.ts";
import { parseConfig } from "@/modules/config/global/index.ts";
import { FILE_POLICY } from "@/modules/web/control/artifact-policy.ts";
import { bindWebServer, headersFor, SECURITY_HEADERS, type WebServer } from "@/modules/web/server.ts";

const KEY = "sk-live-0123456789abcdef";
const PAGE = '<!doctype html>\n<html><head><meta charset="utf-8"><title>Shop &amp; "till"</title><link rel="stylesheet" href="lib/site.css"></head>\n<body><h1>Fresh bread</h1><script src="lib/app.js"></script></body></html>';
const DAY = 24 * 60 * 60 * 1000;
const PUBLIC = "https://box.example.com";

let root: string;
let folder: string;
let db: SqliteDb;
let clock: number;
let audited: { action: string; details?: Record<string, unknown> }[];
let timers: ReturnType<typeof setInterval>[];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "shares-"));
  folder = join(root, "workspace/private/nova/artifacts/shop");
  mkdirSync(join(folder, "lib"), { recursive: true });
  mkdirSync(join(folder, "data"));
  mkdirSync(join(folder, ".git"));
  mkdirSync(join(root, "data"));
  writeFileSync(join(folder, "index.html"), PAGE);
  writeFileSync(join(folder, "second.html"), "<!doctype html><title>Second</title><p>the second page</p>");
  writeFileSync(join(folder, "lib/app.js"), "window.ran = 1");
  writeFileSync(join(folder, "lib/site.css"), "h1{color:red}");
  writeFileSync(join(folder, "data/orders.csv"), "item,total\nbread,3\n");
  writeFileSync(join(folder, "changes.jsonl"), '{"who":"Mira"}\n');
  writeFileSync(join(folder, ".git/config"), "[core]");
  writeFileSync(join(folder, ".draft.html"), "<p>hidden</p>");
  writeFileSync(join(folder, "tool.exe"), "MZ");
  writeFileSync(join(root, "data/secret.txt"), "the daemon's own");
  symlinkSync(join(root, "data/secret.txt"), join(folder, "linked.txt"));
  db = openDatabase(join(root, "data/test.db"));
  await migrate(db);
  clock = Date.UTC(2026, 11, 16, 9, 0, 0);
  audited = [];
  timers = [];
});
afterEach(() => {
  for (const timer of timers) clearInterval(timer);
  db.close();
  rmSync(root, { recursive: true, force: true });
});

type Role = "admin" | "operator" | "viewer";

function setup(options: { publicUrl?: string; known?: Record<string, string>; secrets?: SecretStore; caps?: Partial<typeof SHARE_CAPS>; hash?: (password: string) => Promise<string>; heldMost?: number } = {}) {
  const agents: Record<string, { config: { enabled: boolean } }> = { nova: { config: { enabled: true } } };
  const record = (row: { action: string; details?: Record<string, unknown> }) => void audited.push(row);
  const how = { db, dataDir: join(root, "data"), now: () => clock, hash: options.hash ?? ((password: string) => hashPassword(password, { memoryCost: 1024, timeCost: 1 })), ...(options.caps ? { caps: options.caps } : {}) };
  // With a secret store, as boot starts them: its values are looked for in the live copies now, and each one it comes to hold after.
  const shares = options.secrets ? startShares(how, { agentThere: (id) => agents[id] !== undefined, timers, secrets: options.secrets, audit: { record } }) : new ArtifactShareStore(how);
  const waited: number[] = [];
  const person: { role: Role } = { role: "admin" };
  const control = new Hono<{ Variables: { principal: unknown } }>();
  control.use("*", async (c, next) => {
    c.set("principal", { kind: "user", actor: person.role, role: person.role, user: { id: "u-1", username: person.role === "admin" ? "gading" : "mira", displayName: "x" } });
    await next();
  });
  const config = { people: [], daemon: { dataDir: join(root, "data") }, dashboard: { publicUrl: options.publicUrl ?? PUBLIC } };
  const deps = {
    registry: { get: (id: string) => agents[id] },
    secrets: options.secrets ?? { knownValues: () => options.known ?? {} },
    audit: { record },
    ctx: { configSource: join(root, "config.toml"), config },
    shares,
  };
  registerArtifactShareRoutes(control as never, deps as never);
  const guest = new Hono();
  mountArtifactGuest(guest, { shares, publicUrl: () => config.dashboard.publicUrl, agentThere: (id) => agents[id] !== undefined, now: () => clock, wait: async (ms) => void waited.push(ms), ...(options.heldMost === undefined ? {} : { heldMost: options.heldMost }) });

  const at = { agent: "nova", path: "artifacts/shop/index.html" };
  const post = async (path: string, body: unknown) => {
    const res = await control.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const listed = async (query = "agent=nova&path=artifacts/shop/index.html") => {
    const res = await control.request(`/artifacts/shares?${query}`);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  /** A link made, by its id. */
  const made = async (more: Record<string, unknown> = {}) => (await post("/artifacts/shares", { ...at, days: 7, ...more })).body.link.id as string;
  const open = (path: string, headers: Record<string, string> = {}) => guest.request(`http://box.example.com${path}`, { headers });
  const give = (id: string, password: string, headers: Record<string, string> = {}) =>
    guest.request(`http://box.example.com${GUEST_PATH}/${id}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ password }).toString() });
  /** The address of the artifact's page in the visit a guest's page frames. */
  const frameOf = (html: string) => /<iframe[^>]* src="([^"]+)"/.exec(html)?.[1] ?? "";
  return { agents, shares, control, guest, person, waited, config, at, post, listed, made, open, give, frameOf };
}

/** What makes two answers one answer: the status, the words, and every header. */
const whole = async (res: Response) => ({ status: res.status, body: await res.text(), headers: [...res.headers.entries()].sort() });

describe("what goes into a link's copy", () => {
  test("the folder's own files a page uses, each named with its size; a link, a dotfile, a hidden folder and the edit log stay", async () => {
    const it = setup();
    const before = await it.listed();
    expect(before.status).toBe(200);
    expect(before.body.publicUrl).toBe(PUBLIC);
    expect(before.body.days).toEqual([1, 7, 14]);
    expect(before.body.goes.files.map((one: { path: string }) => one.path)).toEqual(["data/orders.csv", "index.html", "lib/app.js", "lib/site.css", "second.html"]);
    expect(before.body.goes.files.find((one: { path: string }) => one.path === "index.html").bytes).toBe(PAGE.length);
    expect(before.body.goes.bytes).toBe(before.body.goes.files.reduce((sum: number, one: { bytes: number }) => sum + one.bytes, 0));
    // What stays is said where a person would miss it; what is never a page's (a dotfile, a link) is not listed at all.
    expect(before.body.goes.left).toEqual([
      { path: "changes.jsonl", why: "not a kind of file a page uses" },
      { path: "tool.exe", why: "not a kind of file a page uses" },
    ]);
    expect(before.body.links).toEqual([]);

    const id = await it.made();
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const copy = it.shares.copyDir(id);
    const files = (dir: string): string[] => readdirSync(join(copy, dir), { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? files(join(dir, one.name)) : [join(dir, one.name)]));
    expect(files("").sort()).toEqual(["data/orders.csv", "index.html", "lib/app.js", "lib/site.css", "second.html"]);
    expect(readFileSync(join(copy, "index.html"), "utf8")).toBe(PAGE);
    // The daemon's own, readable by nobody else, and named by nothing that gives the link away.
    expect(statSync(join(copy, "index.html")).mode & 0o777).toBe(0o600);
    expect(copy).not.toContain(id);
    expect(readdirSync(join(root, "data/shares"))).toHaveLength(1);
  });

  test("what a check of the page wrote into the folder and the card's picture stay behind, named with why; a page's own picture of a check's name goes where no check is", async () => {
    // An agent had a skill's script draw its pictures into the artifact: beside the page, and in a folder under it.
    const CHECKS = "written by a check of the page, not part of it";
    const beside = ["check.json", "index-desktop.png", "index-desktop-1.png", "index-desktop-check.png", "index-mobile-12.png", "index-mobile-dark.png", "index-tablet.png", "index-devices.png", "index-laptop.png", "index-phone.png"];
    const deck = ["check.json", "check-03.png", "deck.pdf", "notes.md", "sheet.png", "slide-01.png", "more/any.txt"];
    for (const name of beside) writeFileSync(join(folder, name), "x");
    mkdirSync(join(folder, "index-render/more"), { recursive: true });
    for (const name of deck) writeFileSync(join(folder, "index-render", name), "x");
    // The dashboard's card picture of the page, and the page's own: a picture of a check's name in a folder no check
    // wrote in, one beside the check's that a check does not name, and a card picture's name in a folder of the page.
    mkdirSync(join(folder, "assets"));
    for (const name of ["preview.png", "assets/preview.png", "assets/hero-desktop.png", "assets/slide-01.png", "shop-front.png", "desktop.png"]) writeFileSync(join(folder, name), "x");
    const it = setup();
    const listed = await it.listed();
    const goes = ["assets/hero-desktop.png", "assets/preview.png", "assets/slide-01.png", "data/orders.csv", "desktop.png", "index.html", "lib/app.js", "lib/site.css", "second.html", "shop-front.png"];
    expect(listed.body.goes.files.map((one: { path: string }) => one.path)).toEqual(goes);
    const left = (listed.body.goes.left as { path: string; why: string }[]).filter((one) => one.why === CHECKS).map((one) => one.path);
    expect(left.sort()).toEqual([...beside, ...deck.map((name) => `index-render/${name}`)].sort());
    expect((listed.body.goes.left as { path: string; why: string }[]).find((one) => one.path === "preview.png")?.why).toBe("the picture on the page's card in the dashboard, not part of the page");
    // What the panel lists is what is copied: the link's copy holds the first list and nothing of the second.
    const id = await it.made();
    const copy = it.shares.copyDir(id);
    const files = (dir: string): string[] => readdirSync(join(copy, dir), { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? files(join(dir, one.name)) : [join(dir, one.name)]));
    expect(files("").sort()).toEqual(goes);
    expect((await it.listed()).body.links[0].files).toBe(goes.length);
  });

  test("without a check's findings beside them, pictures named as a check names them are the page's and go", async () => {
    for (const name of ["index-desktop.png", "slide-01.png", "sheet.png"]) writeFileSync(join(folder, name), "x");
    const it = setup();
    const listed = await it.listed();
    expect(listed.body.goes.files.map((one: { path: string }) => one.path)).toEqual(["data/orders.csv", "index-desktop.png", "index.html", "lib/app.js", "lib/site.css", "second.html", "sheet.png", "slide-01.png"]);
    expect((listed.body.goes.left as { why: string }[]).map((one) => one.why)).toEqual(["not a kind of file a page uses", "not a kind of file a page uses"]);
  });

  test("a later change to the artifact does not change the copy, and a guest gets the copy", async () => {
    const it = setup();
    const id = await it.made();
    writeFileSync(join(folder, "index.html"), PAGE.replace("Fresh bread", "Stale bread"));
    writeFileSync(join(folder, "lib/app.js"), "window.ran = 2");
    rmSync(join(folder, "second.html"));
    const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text());
    expect(await (await it.open(frame, { "sec-fetch-dest": "iframe" })).text()).toContain("Fresh bread");
    expect(await (await it.open(frame.replace(/index\.html$/, "lib/app.js"))).text()).toBe("window.ran = 1");
    expect((await it.open(frame.replace(/index\.html$/, "second.html"), { "sec-fetch-dest": "iframe" })).status).toBe(200);
  });

  test("a stored secret in any file, as it is or encoded, refuses the link and names the file: nothing is copied", async () => {
    const known = { SHOP_KEY: KEY };
    const ways: Record<string, string | Buffer> = {
      "as it is": `const key = "${KEY}"`,
      hex: Buffer.from(KEY).toString("hex"),
      "hex in capitals": Buffer.from(KEY).toString("hex").toUpperCase(),
      base64: Buffer.from(KEY).toString("base64"),
      "base64 after one byte": Buffer.from(`:${KEY}`).toString("base64"),
      "base64 after two bytes": Buffer.from(`id${KEY}&x=1`).toString("base64"),
      "base64 for an address": Buffer.from(`?>${KEY}`).toString("base64url"),
      "inside bytes that are no text": Buffer.concat([Buffer.from([0, 255, 137, 80]), Buffer.from(KEY), Buffer.from([0, 1])]),
    };
    for (const [way, written] of Object.entries(ways)) {
      const it = setup({ known });
      writeFileSync(join(folder, "data/orders.csv"), written);
      const refused = await it.post("/artifacts/shares", { ...it.at, days: 7 });
      expect(refused.status, way).toBe(422);
      expect(refused.body.plain, way).toBe("data/orders.csv holds a stored secret, so nothing was shared. Take it out of the artifact first.");
      expect(existsSync(join(root, "data/shares")) ? readdirSync(join(root, "data/shares")) : [], way).toEqual([]);
      expect(it.shares.liveOf(), way).toEqual([]);
    }
    expect(holdsSecret(Buffer.from("a key that is not stored: sk-live-ffffffffffffffff"), known)).toBe(false);
    // With a URL's escapes, where the value has a character one escapes.
    expect(holdsSecret(Buffer.from("k=p%40ss%2Fword%3D1234"), { ODD: "p@ss/word=1234" })).toBe(true);
    // A short value or a plain word is not a secret anybody could find without finding it everywhere.
    expect(holdsSecret(Buffer.from("production"), { MODE: "production" })).toBe(false);
  });

  test("the server takes 1, 7 or 14 days and works out the end itself; no public address, no link", async () => {
    const it = setup();
    for (const days of [0, 2, 30, -1, "7", null, 7.5]) expect((await it.post("/artifacts/shares", { ...it.at, days, expiresAt: clock + 999 * DAY })).status, String(days)).toBe(422);
    for (const days of [1, 7, 14]) {
      const link = (await it.post("/artifacts/shares", { ...it.at, days, expiresAt: clock + 999 * DAY })).body.link;
      expect(link.expiresAt, String(days)).toBe(clock + days * DAY);
      expect(link.url).toBe(`${PUBLIC}${GUEST_PATH}/${link.id}`);
    }
    const none = setup({ publicUrl: "" });
    expect((await none.listed()).body.publicUrl).toBeNull();
    const refused = await none.post("/artifacts/shares", { ...none.at, days: 7 });
    expect(refused.status).toBe(409);
    expect(refused.body.plain).toContain("no public address yet");
  });

  test("an artifact has at most twenty live links, and a page that is not there makes none", async () => {
    expect(SHARE_CAPS).toEqual({ copyBytes: 100 * 1024 * 1024, files: 2000, allBytes: 1024 * 1024 * 1024, live: 200, each: 20 });
    const it = setup();
    for (let i = 0; i < 20; i++) expect((await it.post("/artifacts/shares", { ...it.at, days: 1 })).status).toBe(200);
    const more = await it.post("/artifacts/shares", { ...it.at, days: 1 });
    expect(more.status).toBe(409);
    expect(more.body.plain).toContain("This artifact has 20 live links");
    // A link that ended or was revoked is not counted.
    expect((await it.post("/artifacts/shares/revoke", { id: (await it.listed()).body.links[0].id })).status).toBe(200);
    expect((await it.post("/artifacts/shares", { ...it.at, days: 1 })).status).toBe(200);
    clock += DAY + 1;
    expect((await it.post("/artifacts/shares", { ...it.at, days: 1 })).status).toBe(200);
    expect((await it.post("/artifacts/shares", { agent: "nova", path: "artifacts/shop/missing.html", days: 1 })).status).toBe(404);
    expect((await it.post("/artifacts/shares", { agent: "ghost", path: "artifacts/shop/index.html", days: 1 })).status).toBe(404);
  });
});

describe("a secret stored after a link was made", () => {
  // Nothing a rule knows the shape of: only the store's own value hides it.
  const CODE = "bakery-till-7781-moon-4412";
  const store = () => SecretStore.open(join(root, "data/secrets"), {});
  /** Every file of a link's copy, by its path, as text. */
  const copyOf = (dir: string, under = ""): Record<string, string> =>
    Object.fromEntries(
      readdirSync(join(dir, under), { withFileTypes: true }).flatMap((entry) => {
        const rel = under ? `${under}/${entry.name}` : entry.name;
        return entry.isDirectory() ? Object.entries(copyOf(dir, rel)) : [[rel, readFileSync(join(dir, rel), "latin1")]];
      }),
    );
  const holds = (dir: string, value: string) => Object.entries(copyOf(dir)).filter(([, words]) => holdsSecret(Buffer.from(words, "latin1"), { it: value })).map(([path]) => path).sort();
  const write = () => {
    writeFileSync(join(folder, "index.html"), PAGE.replace("Fresh bread", `Fresh bread, till ${CODE}`));
    writeFileSync(join(folder, "lib/app.js"), `window.till = "${CODE}"`);
    writeFileSync(join(folder, "data/orders.csv"), `item,total\n${CODE},3\n`);
    writeFileSync(join(folder, "sources.json"), JSON.stringify({ files: [{ path: "data/orders.csv", rows: 1, columns: ["item", "total"] }], calculations: [] }));
  };

  test("a value written into the page before it was a secret is hidden in the copy before the store answers, and the guest reads the hidden form", async () => {
    const secrets = await store();
    const it = setup({ secrets });
    write();
    const id = await it.made();
    const dir = it.shares.copyDir(id);
    const page = `${GUEST_PATH}/${id}`;
    const frame = it.frameOf(await (await it.open(page)).text());
    // Until it is stored it is no secret, and the guest reads it: in the page, a script, a data file and the sources.
    expect(await (await it.open(frame, { "sec-fetch-dest": "iframe" })).text()).toContain(CODE);
    expect(await (await it.open(page)).text()).toContain(`<td>${CODE}</td>`);
    expect(holds(dir, CODE)).toEqual(["data/orders.csv", "index.html", "lib/app.js"]);

    await secrets.set("TILL_CODE", CODE);
    expect(holds(dir, CODE)).toEqual([]);
    expect(await (await it.open(frame, { "sec-fetch-dest": "iframe" })).text()).toContain("Fresh bread, till [REDACTED:TILL_CODE]");
    expect(await (await it.open(frame.replace(/index\.html$/, "lib/app.js"))).text()).toBe('window.till = "[REDACTED:TILL_CODE]"');
    expect(await (await it.open(frame.replace(/index\.html$/, "data/orders.csv"))).text()).toBe("item,total\n[REDACTED:TILL_CODE],3\n");
    // What was made from the copy and kept is made again: the sources' rows.
    const shell = await (await it.open(page)).text();
    expect(shell).toContain("<td>[REDACTED:TILL_CODE]</td>");
    expect(shell).not.toContain(CODE);
    // The link is the same link, weighed as it is now; the artifact's own files are the agent's, and are as they were.
    const row = it.shares.live(id)!;
    expect(row.copyBytes).toBe(Object.values(copyOf(dir)).reduce((sum, words) => sum + words.length, 0));
    expect(readFileSync(join(folder, "lib/app.js"), "utf8")).toContain(CODE);
    expect(audited.filter((one) => one.action === "artifact_share_secret_hidden")).toEqual([{ action: "artifact_share_secret_hidden", actor: "system", details: { agent: "nova", path: "artifacts/shop/index.html", link: linkName(id) } }] as never);
    expect(JSON.stringify(audited)).not.toContain(id);
  });

  test("where the value cannot be hidden, encoded or in a file that is no text, the link is revoked; a link that never held it is left alone", async () => {
    const ways: Record<string, [string, string | Buffer]> = {
      hex: ["data/orders.csv", Buffer.from(CODE).toString("hex")],
      "base64 after one byte": ["lib/app.js", `atob("${Buffer.from(`:${CODE}`).toString("base64")}")`],
      "inside bytes that are no text": ["data/orders.csv", Buffer.concat([Buffer.from([0, 255, 137, 80]), Buffer.from(CODE), Buffer.from([0, 1])])],
      "in a picture": ["lib/logo.png", Buffer.concat([Buffer.from([137, 80, 78, 71]), Buffer.from(CODE)])],
    };
    for (const [way, [file, written]] of Object.entries(ways)) {
      const secrets = await SecretStore.open(mkdtempSync(join(root, "store-")), {});
      const it = setup({ secrets });
      const clean = await it.made();
      const before = copyOf(it.shares.copyDir(clean));
      writeFileSync(join(folder, file), written);
      const id = await it.made();
      const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text());
      audited = [];
      await secrets.set("TILL_CODE", CODE);
      expect(it.shares.live(id), way).toBeNull();
      expect(it.shares.byId(id)?.revokedBy, way).toBe(REVOKED_FOR_SECRET);
      expect(existsSync(it.shares.copyDir(id)), way).toBe(false);
      expect(await (await it.open(`${GUEST_PATH}/${id}`)).text(), way).toBe(GONE_PAGE);
      expect((await it.open(frame.replace(/index\.html$/, file))).status, way).toBe(404);
      expect(audited, way).toEqual([{ action: "artifact_share_revoked", actor: "system", details: { agent: "nova", path: "artifacts/shop/index.html", link: linkName(id), why: "a stored secret in its copy" } }] as never);
      expect(copyOf(it.shares.copyDir(clean)), way).toEqual(before);
      expect(it.shares.live(clean)?.id, way).toBe(clean);
      it.shares.revoke(clean, "the test");
      writeFileSync(join(folder, "data/orders.csv"), "item,total\nbread,3\n");
      writeFileSync(join(folder, "lib/app.js"), "window.ran = 1");
      rmSync(join(folder, "lib/logo.png"), { force: true });
    }
  });

  test("a secret replaced, several stored in one write, one stored by another process and one stored again after it was deleted are each looked for", async () => {
    const secrets = await store();
    const it = setup({ secrets });
    const values = { replaced: "bakery-oven-1188-sun-9917", together: "bakery-door-5521-star-0043", theirs: "bakery-cart-6612-rain-7781", again: "bakery-roof-9034-wind-2256" };
    await secrets.set("OVEN", "the-value-before-0001");
    await secrets.set("ROOF", values.again);
    await secrets.delete("ROOF");
    writeFileSync(join(folder, "lib/app.js"), `window.all = ${JSON.stringify(Object.values(values))}`);
    const dir = it.shares.copyDir(await it.made());
    const held = () => Object.values(values).filter((value) => holds(dir, value).length > 0);
    expect(held()).toEqual(Object.values(values));
    await secrets.set("OVEN", values.replaced);
    expect(held()).toEqual([values.together, values.theirs, values.again]);
    await secrets.setMany({ DOOR: values.together, OTHER: "another-value-0002" });
    expect(held()).toEqual([values.theirs, values.again]);
    await (await store()).set("CART", values.theirs);
    // Read again by the running store where it is next asked for one it does not hold.
    expect(secrets.resolve("CART")).toBe(values.theirs);
    await eventually(() => held().length === 1, 4_000, "the other process's value hidden");
    await secrets.set("ROOF", values.again);
    expect(held()).toEqual([]);
    expect(readFileSync(join(dir, "lib/app.js"), "utf8")).toBe('window.all = ["[REDACTED:OVEN]","[REDACTED:DOOR]","[REDACTED:CART]","[REDACTED:ROOF]"]');
    // A short value and a plain word are hidden nowhere, here as in a chat.
    await secrets.set("MODE", "window");
    expect(readFileSync(join(dir, "lib/app.js"), "utf8")).toStartWith("window.all");
  });

  test("a secret stored while a link's copy is being written refuses the link, and names the file", async () => {
    const secrets = await store();
    const hashing: (() => void)[] = [];
    const it = setup({
      secrets,
      hash: async () => {
        await new Promise<void>((done) => hashing.push(done));
        return "$argon2id$held";
      },
    });
    write();
    const making = it.post("/artifacts/shares", { ...it.at, days: 7, password: "bread-and-butter" });
    // Every file was looked through and copied while the value was no secret; the row is not written yet.
    await eventually(() => hashing.length === 1, 4_000, "the copy written");
    await secrets.set("TILL_CODE", CODE);
    hashing[0]!();
    const refused = await making;
    expect(refused.status).toBe(422);
    expect(refused.body.plain).toBe("data/orders.csv holds a stored secret, so nothing was shared. Take it out of the artifact first.");
    expect(readdirSync(join(root, "data/shares"))).toEqual([]);
    expect(it.shares.liveOf()).toEqual([]);
  });

  test("as the daemon starts, the live copies are looked through for what was stored while it was stopped", async () => {
    const first = setup({ secrets: await store() });
    write();
    const id = await first.made();
    // Another process, with no daemon running to tell.
    await (await store()).set("TILL_CODE", CODE);
    const second = setup({ secrets: await store() });
    await eventually(() => holds(second.shares.copyDir(id), CODE).length === 0, 4_000, "the copy looked through at the start");
    const frame = second.frameOf(await (await second.open(`${GUEST_PATH}/${id}`)).text());
    expect(await (await second.open(frame.replace(/index\.html$/, "lib/app.js"))).text()).toBe('window.till = "[REDACTED:TILL_CODE]"');
  });
});

describe("how much a link may hold", () => {
  const sizes = () => ({ page: PAGE.length, all: [PAGE, "<!doctype html><title>Second</title><p>the second page</p>", "window.ran = 1", "h1{color:red}", "item,total\nbread,3\n"].reduce((sum, one) => sum + one.length, 0) });

  test("a copy past its size or its number of files is refused in words, with nothing left behind", async () => {
    const { all } = sizes();
    const large = setup({ caps: { copyBytes: all - 1 } });
    const refused = await large.post("/artifacts/shares", { ...large.at, days: 7 });
    expect(refused.status).toBe(413);
    expect(refused.body.plain).toContain("too large to share");
    const exact = setup({ caps: { copyBytes: all } });
    expect((await exact.post("/artifacts/shares", { ...exact.at, days: 7 })).status).toBe(200);
    const many = setup({ caps: { files: 4 } });
    const over = await many.post("/artifacts/shares", { ...many.at, days: 7 });
    expect(over.status).toBe(413);
    expect(over.body.plain).toBe("This artifact has more than 4 files: too many to share.");
    expect(readdirSync(join(root, "data/shares"))).toHaveLength(1);
  });

  test("the live links of an install are counted, and an ended link is not one of them", async () => {
    const it = setup({ caps: { live: 2 } });
    writeFileSync(join(folder, "other.html"), "<!doctype html><title>Other</title>");
    const other = { agent: "nova", path: "artifacts/shop/other.html" };
    expect((await it.post("/artifacts/shares", { ...it.at, days: 1 })).status).toBe(200);
    expect((await it.post("/artifacts/shares", { ...other, days: 7 })).status).toBe(200);
    const third = await it.post("/artifacts/shares", { ...it.at, days: 7 });
    expect(third.status).toBe(409);
    expect(third.body.plain).toBe("There are 2 live links already. Revoke one first.");
    clock += DAY + 1;
    expect((await it.post("/artifacts/shares", { ...it.at, days: 7 })).status).toBe(200);
  });

  test("what the live links hold together has a limit too, and a revoked link's room is free again", async () => {
    const { all } = sizes();
    const room = setup({ caps: { allBytes: all * 2 - 1 } });
    const first = await room.made();
    const full = await room.post("/artifacts/shares", { ...room.at, days: 7 });
    expect(full.status).toBe(413);
    expect(full.body.plain).toContain("The live links together would hold more than");
    expect((await room.post("/artifacts/shares/revoke", { id: first })).status).toBe(200);
    expect((await room.post("/artifacts/shares", { ...room.at, days: 7 })).status).toBe(200);
  });

  test("a page too large to be a page is not shared, and a file too large stays behind with why", async () => {
    const it = setup();
    writeFileSync(join(folder, "big.html"), `<!doctype html><title>Big</title>${"x".repeat(2 * 1024 * 1024)}`);
    expect((await it.listed()).body.goes.left).toContainEqual({ path: "big.html", why: "a page larger than 2 MB" });
    const refused = await it.post("/artifacts/shares", { agent: "nova", path: "artifacts/shop/big.html", days: 7 });
    expect([413, 422]).toContain(refused.status);
    expect(it.shares.liveOf()).toEqual([]);
  });

  test("a file that grew after it was weighed is not read past that weight: nothing is written of it, and nothing is shared", async () => {
    const it = setup();
    const place = { ok: true as const, agent: "nova", under: realpathSync(join(root, "workspace/private/nova")), path: "artifacts/shop/index.html", folder: "artifacts/shop", name: "index.html" };
    // The files are weighed, and the first of them read, before this call gives its promise back: the last one grows
    // while the others are copied.
    const making = it.shares.create({ place, title: "Shop", days: 7, by: "gading", known: () => ({}) });
    appendFileSync(join(folder, "second.html"), "x".repeat(64 * 1024));
    expect(await making).toEqual({ ok: false, status: 422, why: "unread", file: "second.html" });
    expect(readdirSync(join(root, "data/shares"))).toEqual([]);
    expect(it.shares.liveOf()).toEqual([]);
    // Weighed again as it is now, it goes.
    const again = await it.shares.create({ place, title: "Shop", days: 7, by: "gading", known: () => ({}) });
    expect(again.ok && again.row.copyBytes).toBe(sizes().all + 64 * 1024);
  });

  test("two links made at once where one more is allowed: the second is refused where its row would be written, and leaves no copy", async () => {
    const hashing: (() => void)[] = [];
    const it = setup({
      caps: { live: 2 },
      hash: async () => {
        await new Promise<void>((done) => hashing.push(done));
        return "$argon2id$held";
      },
    });
    await it.made();
    const both = [it.post("/artifacts/shares", { ...it.at, days: 7, password: "bread-and-butter" }), it.post("/artifacts/shares", { ...it.at, days: 7, password: "bread-and-butter" })];
    // Both were counted while one link was live, and both copies are written.
    await eventually(() => hashing.length === 2, 4_000, "both copies written");
    for (const done of hashing) done();
    const answers = (await Promise.all(both)).sort((a, b) => a.status - b.status);
    expect(answers.map((one) => one.status)).toEqual([200, 409]);
    expect(answers[1]!.body.plain).toBe("There are 2 live links already. Revoke one first.");
    expect(it.shares.liveOf()).toHaveLength(2);
    expect(readdirSync(join(root, "data/shares"))).toHaveLength(2);
  });
});

describe("a guest opens a link", () => {
  test("the page around the artifact: its title as text, when it ends, a frame with no origin, and no script at all", async () => {
    const it = setup();
    const id = await it.made();
    const answer = await it.open(`${GUEST_PATH}/${id}`);
    const html = await answer.text();
    expect(answer.status).toBe(200);
    expect(html).toContain("<strong>Shop &amp; &quot;till&quot;</strong>");
    expect(html).toContain("This link ends 23 Dec 2026.");
    expect(html).not.toContain("<script");
    const frame = /<iframe[^>]*>/.exec(html)![0];
    expect(frame).toContain('sandbox="allow-scripts"');
    expect(frame).toContain(" credentialless ");
    expect(frame).toContain('referrerpolicy="no-referrer"');
    expect(frame).not.toContain("allow=");
    expect(it.frameOf(html)).toMatch(new RegExp(`^${GUEST_PATH}/${id}/[0-9a-z]{8,11}[A-Za-z0-9_-]{43}/index\\.html$`));
    const policy = answer.headers.get("content-security-policy")!;
    const visit = it.frameOf(html).replace(/index\.html$/, "");
    expect(policy).toBe(
      [
        "default-src 'none'",
        "script-src 'none'",
        `style-src 'nonce-${/style-src 'nonce-([0-9a-f]{32})'/.exec(policy)?.[1]}' 'self'`,
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'none'",
        `frame-src http://box.example.com${visit} https://box.example.com${visit}`,
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "require-trusted-types-for 'script'",
      ].join("; "),
    );
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(answer.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(answer.headers.get("permissions-policy")).toContain("camera=()");
    expect(answer.headers.get("set-cookie")).toBeNull();
    // What the server's table adds to it: nothing frames it, and no policy of the dashboard's in place of its own.
    expect(headersFor(`${GUEST_PATH}/${id}`)["X-Frame-Options"]).toBe("DENY");
    expect(headersFor(`${GUEST_PATH}/${id}`)["Content-Security-Policy"]).toBeUndefined();
    expect(headersFor(`${GUEST_PATH}/${id}`)["Referrer-Policy"]).toBe("no-referrer");
    expect(headersFor(`${visit}index.html`)["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(headersFor(`${visit}index.html`)["X-Content-Type-Options"]).toBe("nosniff");
  });

  test("a title an agent wrote is never markup there, and is cut to a length", () => {
    const html = shellPage({ nonce: "0".repeat(32), title: `</title><script>alert(1)</script><img src=x onerror=alert(2)>"'&${"x".repeat(500)}`, expiresAt: clock, frame: `${GUEST_PATH}/x/y/"><script>alert(3)</script>` });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html.match(/<iframe/g)).toHaveLength(1);
    expect(html).toContain("&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    // Cut by characters as it was written, before any of it is escaped.
    expect(html).toContain(`&amp;${"x".repeat(96)}</title>`);
    expect(html).not.toContain("x".repeat(97));
  });

  test("the copy's files, the page and what it loads, under a guest's policy; nothing of them to a tab, nothing that climbs out", async () => {
    const it = setup();
    const id = await it.made();
    const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text());
    const visit = frame.replace(/index\.html$/, "");
    const page = await it.open(frame, { "sec-fetch-dest": "iframe" });
    expect(page.status).toBe(200);
    const policy = page.headers.get("content-security-policy")!;
    expect(policy).toStartWith("sandbox allow-scripts;");
    // Only the page around it, which is the daemon's own, frames it: `'self'` is in no other place.
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy.replace("frame-ancestors 'self'", "")).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|'self'/);
    expect(policy).toContain(`connect-src http://box.example.com${visit} https://box.example.com${visit}`);
    for (const [file, type] of Object.entries({ "lib/app.js": "text/javascript", "lib/site.css": "text/css", "data/orders.csv": "text/csv" })) {
      const answer = await it.open(`${visit}${file}`, { "sec-fetch-dest": "empty" });
      expect(answer.status, file).toBe(200);
      expect(answer.headers.get("content-type"), file).toStartWith(type);
      expect(answer.headers.get("set-cookie"), file).toBeNull();
    }
    const gone = await whole(await it.open(`${GUEST_PATH}/${"A".repeat(22)}`));
    // In a tab: the page, a script, a data file alike. Whoever has the address has the page around it, not its parts.
    for (const file of ["index.html", "lib/app.js", "data/orders.csv"]) expect(await whole(await it.open(`${visit}${file}`, { "sec-fetch-dest": "document" })), file).toEqual(gone);
    // What is not in the copy, by any spelling.
    for (const out of ["changes.jsonl", ".draft.html", "linked.txt", "tool.exe", "..%2f..%2ftest.db", "%2e%2e/%2e%2e/test.db", "lib/../../../test.db", "missing.html"]) {
      const answer = await it.open(`${visit}${out}`, { "sec-fetch-dest": "empty" });
      expect(answer.status, out).toBe(404);
      expect(answer.headers.get("location"), out).toBeNull();
    }
    // A link placed in the copy by somebody else's hand is still no way out of it.
    symlinkSync(join(root, "data/secret.txt"), join(it.shares.copyDir(id), "planted.txt"));
    expect((await it.open(`${visit}planted.txt`)).status).toBe(404);
  });

  test("a page named at length in another script is framed by its whole address, and opens", async () => {
    const it = setup();
    const name = `${"é".repeat(120)}.html`;
    writeFileSync(join(folder, name), "<!doctype html><title>Long</title><p>a long name</p>");
    const id = await it.made({ path: `artifacts/shop/${name}` });
    const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text());
    expect(frame.length).toBeGreaterThan(700);
    expect(frame).toEndWith(`/${encodeURIComponent(name)}`);
    const page = await it.open(frame, { "sec-fetch-dest": "iframe" });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("a long name");
  });

  test("the files being sent to guests hold so much together and no more: past it a file is busy until one is sent or given up", async () => {
    const it = setup({ heldMost: PAGE.length + 20 });
    const id = await it.made();
    const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text());
    const visit = frame.replace(/index\.html$/, "");
    const ask = (file: string, method = "GET") => it.guest.request(`http://box.example.com${visit}${file}`, { method, headers: { "sec-fetch-dest": file.endsWith(".html") ? "iframe" : "empty" } });
    // The page and a script are read and not yet sent: there is no room for a third file.
    const [page, script] = [await ask("index.html"), await ask("lib/app.js")];
    expect([page.status, script.status]).toEqual([200, 200]);
    const busy = await ask("lib/site.css");
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("5");
    expect(busy.headers.get("cache-control")).toBe("no-store");
    expect(await busy.text()).toBe("Too many people are opening shared pages just now. Try again in a moment.");
    // Sent: its room is free again.
    expect(await page.text()).toContain("Fresh bread");
    const styles = await ask("lib/site.css");
    expect(styles.status).toBe(200);
    expect((await ask("index.html")).status).toBe(503);
    // Given up by the guest: free too.
    await script.body!.cancel();
    await styles.body!.cancel();
    const again = await ask("index.html");
    expect(again.status).toBe(200);
    await again.body!.cancel();
    // What asks only for the headers is sent no body and holds nothing, however often it asks.
    for (let asked = 0; asked < 5; asked++) expect((await ask("index.html", "HEAD")).status).toBe(200);
    const last = await ask("index.html");
    expect(last.status).toBe(200);
    expect(await last.text()).toContain("Fresh bread");
  });

  test("a visit holds only as it was signed, for its own link, until its end", async () => {
    const it = setup();
    const [one, two] = [await it.made(), await it.made()];
    const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${one}`)).text());
    const visit = frame.split("/")[4]!;
    const file = (id: string, with_: string) => it.open(`${GUEST_PATH}/${id}/${with_}/lib/app.js`);
    expect((await file(one, visit)).status).toBe(200);
    const gone = await whole(await it.open(`${GUEST_PATH}/${"A".repeat(22)}`));
    const later = (Number.parseInt(visit.slice(0, -43), 36) + DAY).toString(36).padStart(8, "0");
    const forged = [
      `${later}${visit.slice(-43)}`,
      `${visit.slice(0, -1)}${visit.endsWith("A") ? "B" : "A"}`,
      visit.slice(1),
      `${visit}A`,
      visit.toUpperCase(),
      `${visit.slice(0, -43)}.${visit.slice(-43)}`,
      "x",
    ];
    for (const bad of forged) expect(await whole(await file(one, bad)), bad).toEqual(gone);
    // Another link's visit is not this one's.
    expect(await whole(await file(two, visit))).toEqual(gone);
    // It ends twelve hours on, though the link has days left; the link then gives another.
    clock += 12 * 60 * 60 * 1000 + 1;
    expect(await whole(await file(one, visit))).toEqual(gone);
    const again = it.frameOf(await (await it.open(`${GUEST_PATH}/${one}`)).text());
    expect(again).not.toBe(frame);
    expect((await it.open(again, { "sec-fetch-dest": "iframe" })).status).toBe(200);
    // A second daemon (a restart) signs with another key: yesterday's visit opens nothing there.
    const restarted = new Hono();
    mountArtifactGuest(restarted, { shares: it.shares, publicUrl: () => PUBLIC, agentThere: () => true, now: () => clock });
    expect((await restarted.request(`http://box.example.com${again}`, { headers: { "sec-fetch-dest": "iframe" } })).status).toBe(404);
  });

  test("opened is counted once a visit, where the artifact's page reaches the frame, never by the page around it", async () => {
    const it = setup();
    const id = await it.made();
    const shell = await (await it.open(`${GUEST_PATH}/${id}`)).text();
    // What a chat app's link preview does: the page around it, and nothing more.
    await it.open(`${GUEST_PATH}/${id}`);
    expect((await it.listed()).body.links[0].opened).toBe(0);
    const frame = it.frameOf(shell);
    await it.open(frame, { "sec-fetch-dest": "iframe" });
    await it.open(frame.replace(/index\.html$/, "lib/app.js"));
    await it.open(frame.replace(/index\.html$/, "second.html"), { "sec-fetch-dest": "iframe" });
    await it.open(frame, { "sec-fetch-dest": "iframe" });
    const link = (await it.listed()).body.links[0];
    expect(link.opened).toBe(1);
    expect(link.lastOpenedAt).toBe(clock);
    // The page around it opened again a minute on is another visit.
    clock += 60_000;
    await it.open(it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text()), { "sec-fetch-dest": "iframe" });
    expect((await it.listed()).body.links[0].opened).toBe(2);
  });
});

describe("a guest reads the sources, and writes nothing", () => {
  const orders = `item,total\n${Array.from({ length: 25 }, (_, i) => `bread ${i + 1},${i + 3}`).join("\n")}\n`;
  const sources = {
    files: [
      { path: "data/orders.csv", rows: 25, columns: ["item", "total"] },
      { path: "data/menu.json", rows: 2, columns: ["name"] },
      { path: "data/lost.csv", rows: 9, columns: ["a"] },
    ],
    calculations: [
      { id: "revenue", name: "Revenue <script>alert(1)</script>", from: "data/orders.csv", rows: 25, result: "Rp 375", how: "SELECT SUM(total) FROM orders\n-- </pre><img src=x onerror=alert(2)>" },
      { id: "average", name: "Average", uses: ["revenue"], result: "Rp 15", how: "Revenue / 25" },
    ],
  };
  const write = () => {
    writeFileSync(join(folder, "data/orders.csv"), orders);
    writeFileSync(join(folder, "data/menu.json"), JSON.stringify([{ name: "Bread <b>bold</b>" }, { name: "Butter" }]));
    writeFileSync(join(folder, "sources.json"), JSON.stringify(sources));
  };
  const panel = (html: string) => /<details class="src">[\s\S]*<\/details><\/header>/.exec(html)?.[0] ?? "";

  test("the files with the artifact's own numbers and a file's first rows, the calculations with how each is worked out; all of it text", async () => {
    const it = setup();
    write();
    const id = await it.made();
    // What the guest reads is the copy's: the artifact's later words are not in it.
    writeFileSync(join(folder, "sources.json"), JSON.stringify({ files: [], calculations: [{ id: "later", name: "Written later", result: "0", how: "x" }] }));
    const answer = await it.open(`${GUEST_PATH}/${id}`);
    const html = await answer.text();
    const shown = panel(html);
    expect(shown).toStartWith('<details class="src"><summary>Sources · 3</summary><div class="panel">');
    expect(shown).not.toContain("Written later");
    expect(shown).toContain("<b>data/orders.csv</b><span>25 rows · 2 columns · ");
    expect(shown).toContain("<th>item</th><th>total</th>");
    expect(shown).toContain("<td>bread 1</td><td>3</td>");
    expect(shown).toContain("<td>bread 20</td><td>22</td>");
    expect(shown).not.toContain("bread 21");
    expect(shown).toContain("The first 20 of 25 rows.");
    expect(shown).toContain("<td>Bread &lt;b&gt;bold&lt;/b&gt;</td>");
    expect(shown).toContain("2 rows.");
    // A file named and not there is said, never an empty table.
    expect(shown).toContain('<div class="entry"><b>data/lost.csv</b><span>9 rows · 1 column</span><span class="wrong">Named, but not in this copy.</span></div>');
    expect(shown).toContain("data/lost.csv is named, but it is not in the artifact");
    expect(shown).toContain("<b>Revenue &lt;script&gt;alert(1)&lt;/script&gt;</b><span>Rp 375</span>");
    expect(shown).toContain('<p class="note">From data/orders.csv · 25 rows</p><pre>SELECT SUM(total) FROM orders\n-- &lt;/pre&gt;&lt;img src=x onerror=alert(2)&gt;</pre>');
    expect(shown).toContain('<p class="note">Uses revenue</p><pre>Revenue / 25</pre>');
    // Nothing in it runs, loads or sends: no script, no picture, no form, no link, and one frame on the page.
    expect(html).not.toMatch(/<script|<img|<form|<a |<input|<button|<[^>]* on[a-z]+=/);
    expect(html.match(/<iframe/g)).toHaveLength(1);
    expect(answer.headers.get("content-security-policy")).toContain("script-src 'none'");
  });

  test("a figure is shown whole, and words past their length end in a mark that says they were cut", async () => {
    // Read on a guest's page: "Nov $25,96" where the artifact said "$25,966", cut with nothing to say so.
    const it = setup();
    const months = "Jun $18,555 / Jul $20,270 / Aug $22,304 / Sep $21,890 / Oct $24,985 / Nov $25,966";
    writeFileSync(join(folder, "data/orders.csv"), `item,total\n${"w".repeat(90)},1\n`);
    writeFileSync(join(folder, "sources.json"), JSON.stringify({ files: [{ path: "data/orders.csv", rows: 6018, columns: ["item", "total"] }], calculations: [{ id: "m", name: "Revenue per month", from: "data/orders.csv", rows: 6018, result: months, how: "x" }, { id: "long", name: "Long", uses: ["m"], result: "9".repeat(500), how: "x" }] }));
    const shown = panel(await (await it.open(`${GUEST_PATH}/${await it.made()}`)).text());
    expect(shown).toContain(`<span>${months}</span>`);
    expect(shown).toContain(`<span>${"9".repeat(399)}…</span>`);
    expect(shown).toContain(`<td>${"w".repeat(79)}…</td>`);
    expect(shown).toContain("<span>6,018 rows · 2 columns · ");
    expect(shown).toContain("From data/orders.csv · 6,018 rows");
  });

  test("an artifact that names no sources has no Sources; one whose file is wrong has it, with what is wrong", async () => {
    const it = setup();
    const none = await it.made();
    expect(await (await it.open(`${GUEST_PATH}/${none}`)).text()).not.toContain('<details class="src">');
    writeFileSync(join(folder, "sources.json"), "{ not json");
    const wrong = panel(await (await it.open(`${GUEST_PATH}/${await it.made()}`)).text());
    expect(wrong).toStartWith('<details class="src"><summary>Sources</summary>');
    expect(wrong).toContain('<ul class="wrong"><li>sources.json is not valid JSON.</li></ul>');
    expect(wrong).toContain("No data files are listed.");
  });

  test("a large file's rows are not read for the page, and a link with a password shows no sources before it", async () => {
    const it = setup();
    write();
    writeFileSync(join(folder, "data/orders.csv"), `item,total\n${"bread,3\n".repeat(140_000)}`);
    const id = await it.made({ password: "bread-and-butter" });
    const asked = await (await it.open(`${GUEST_PATH}/${id}`)).text();
    expect(asked).not.toContain('<details class="src">');
    expect(asked).not.toContain("orders.csv");
    const cookie = (await it.give(id, "bread-and-butter")).headers.get("set-cookie")!.split(";")[0]!;
    const shown = panel(await (await it.open(`${GUEST_PATH}/${id}`, { cookie })).text());
    expect(shown).toContain("<b>data/orders.csv</b>");
    expect(shown).toContain("Too large to show its rows here.");
    expect(shown).not.toContain("<td>bread</td>");
  });
});

describe("a link that is not there", () => {
  test("unknown, ended, revoked and of an agent that was removed: one answer, the same in status, words and headers, with no cookie", async () => {
    const it = setup();
    const [ended, revoked, orphan, live] = [await it.made({ days: 1 }), await it.made(), await it.made(), await it.made({ password: "bread-and-butter" })];
    const frames = Object.fromEntries(await Promise.all([ended, revoked, orphan].map(async (id) => [id, it.frameOf(await (await it.open(`${GUEST_PATH}/${id}`)).text())])));
    const unknown = await whole(await it.open(`${GUEST_PATH}/${"A".repeat(22)}`));
    expect(unknown.status).toBe(404);
    expect(unknown.body).toBe(GONE_PAGE);
    expect(unknown.body).toContain("This link is not there");
    expect(unknown.headers.some(([name]) => name === "set-cookie")).toBe(false);
    // A live link's id with a character more, or one less, is not that link; nor is anything not shaped as an id.
    expect((await it.open(`${GUEST_PATH}/${live}`)).status).toBe(200);
    for (const id of [`${live}x`, live.slice(0, 21), "short", "a".repeat(23), `${"a".repeat(21)}.`, encodeURIComponent(`${"a".repeat(21)}/`), `${"a".repeat(21)}%00`]) expect(await whole(await it.open(`${GUEST_PATH}/${id}`)), id).toEqual(unknown);

    clock += DAY + 1;
    expect((await it.post("/artifacts/shares/revoke", { id: revoked })).status).toBe(200);
    // The copy goes with the revoke, at once.
    expect(existsSync(it.shares.copyDir(revoked))).toBe(false);
    const other = setup();
    other.agents.ghost = { config: { enabled: true } };
    delete it.agents.nova;

    for (const [what, id] of Object.entries({ ended, revoked, orphan })) {
      expect(await whole(await it.open(`${GUEST_PATH}/${id}`)), what).toEqual(unknown);
      expect(await whole(await it.give(id, "x")), `${what}, a password given`).toEqual(unknown);
      expect(await whole(await it.open(frames[id]!, { "sec-fetch-dest": "iframe" })), `${what}, its page`).toEqual(unknown);
      expect(await whole(await it.open(frames[id]!.replace(/index\.html$/, "lib/app.js"))), `${what}, a file`).toEqual(unknown);
    }
  });

  test("a revoke stops a frame that is already open; what an ended link and a removed agent left is swept", async () => {
    const it = setup();
    const [kept, ended] = [await it.made(), await it.made({ days: 1 })];
    const frame = it.frameOf(await (await it.open(`${GUEST_PATH}/${kept}`)).text());
    expect((await it.open(frame.replace(/index\.html$/, "data/orders.csv"))).status).toBe(200);
    // A copy cut off while it was made, and a folder nobody's row names.
    mkdirSync(join(root, "data/shares/half.making"));
    mkdirSync(join(root, "data/shares/stray"));
    clock += DAY + 1;
    expect(it.shares.sweep(() => true)).toEqual({ revoked: 0, removed: 3 });
    expect(existsSync(it.shares.copyDir(ended))).toBe(false);
    expect(existsSync(it.shares.copyDir(kept))).toBe(true);
    expect(it.shares.sweep(() => false)).toEqual({ revoked: 1, removed: 0 });
    expect(existsSync(it.shares.copyDir(kept))).toBe(false);
    expect(it.shares.byId(kept)?.revokedBy).toBe("the agent was removed");
    expect((await it.open(frame.replace(/index\.html$/, "data/orders.csv"))).status).toBe(404);
  });
});

describe("a link with a password", () => {
  test("nothing of the artifact before the password; the right one begins a visit kept in the link's own cookie", async () => {
    const it = setup();
    const id = await it.made({ password: "bread-and-butter" });
    expect(it.shares.byId(id)!.passwordHash).toStartWith("$argon2");
    expect((await it.listed()).body.links[0].password).toBe(true);
    expect(JSON.stringify((await it.listed()).body)).not.toContain("argon2");
    const asked = await it.open(`${GUEST_PATH}/${id}`);
    const form = await asked.text();
    expect(asked.status).toBe(200);
    expect(form).toContain(`<form method="post" action="${GUEST_PATH}/${id}">`);
    expect(form).not.toContain("Shop");
    expect(form).not.toContain("<iframe");
    expect(form).not.toContain("<script");
    expect(asked.headers.get("content-security-policy")).toContain("form-action 'self'");
    expect(asked.headers.get("content-security-policy")).toContain("frame-src 'none'");
    expect(asked.headers.get("set-cookie")).toBeNull();

    const wrong = await it.give(id, "bread");
    expect(wrong.status).toBe(403);
    expect(await wrong.text()).toContain("That password is not right.");
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const right = await it.give(id, "bread-and-butter", { origin: "https://box.example.com" });
    expect(right.status).toBe(303);
    expect(right.headers.get("location")).toBe(`${GUEST_PATH}/${id}`);
    const cookie = right.headers.get("set-cookie")!;
    expect(cookie).toMatch(new RegExp(`^nouride_visit=[0-9a-z]{8,11}[A-Za-z0-9_-]{43}; Path=${GUEST_PATH}/${id}; HttpOnly; SameSite=Strict$`));
    expect((await it.guest.request(`https://box.example.com${GUEST_PATH}/${id}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=bread-and-butter" })).headers.get("set-cookie")).toEndWith("; Secure");

    const visit = cookie.split(";")[0]!;
    const opened = await it.open(`${GUEST_PATH}/${id}`, { cookie: `nouride_session=a-members-session; ${visit}` });
    const frame = it.frameOf(await opened.text());
    expect(frame).toBe(`${GUEST_PATH}/${id}/${visit.split("=")[1]}/index.html`);
    expect((await it.open(frame, { "sec-fetch-dest": "iframe" })).status).toBe(200);
    // Another link's cookie, and a made-up one, ask for the password again.
    const other = await it.made({ password: "another-one" });
    expect(await (await it.open(`${GUEST_PATH}/${other}`, { cookie: visit })).text()).toContain("This page has a password");
    expect(await (await it.open(`${GUEST_PATH}/${id}`, { cookie: "nouride_visit=zzzzzzzz" + "A".repeat(43) })).text()).toContain("This page has a password");
  });

  test("a wrong password slows that link's next check, longer each time and never past four seconds; the right one clears it", async () => {
    const it = setup();
    const [id, other] = [await it.made({ password: "bread-and-butter" }), await it.made({ password: "bread-and-butter" })];
    for (let i = 0; i < 8; i++) expect((await it.give(id, `wrong-${i}`)).status).toBe(403);
    expect(it.waited).toEqual([250, 500, 1000, 2000, 4000, 4000, 4000]);
    // Slowed, never locked: the right password still opens it, and another link was never slowed.
    expect((await it.give(other, "bread-and-butter")).status).toBe(303);
    expect((await it.give(id, "bread-and-butter")).status).toBe(303);
    expect(it.waited).toHaveLength(8);
    expect((await it.give(id, "wrong")).status).toBe(403);
    expect(it.waited).toHaveLength(8);
    // What it earned is forgotten ten minutes after the last wrong one.
    await it.give(id, "wrong");
    clock += 10 * 60 * 1000 + 1;
    const before = it.waited.length;
    await it.give(id, "wrong");
    expect(it.waited).toHaveLength(before);
  });

  /** A guest's server whose checks are held until the test lets each go, and whose slowed checks wait the same way. */
  const heldChecks = (it: ReturnType<typeof setup>) => {
    const seen = { checks: 0, held: [] as (() => void)[], slowed: [] as (() => void)[] };
    const slow = new Hono();
    mountArtifactGuest(slow, {
      shares: it.shares,
      publicUrl: () => PUBLIC,
      agentThere: () => true,
      now: () => clock,
      verify: async (password) => {
        seen.checks++;
        if (password === "at-once") return false;
        await new Promise<void>((done) => seen.held.push(done));
        return password === "bread-and-butter";
      },
      wait: () => new Promise<void>((done) => seen.slowed.push(done)),
    });
    const give = (id: string, password = "x") => slow.request(`http://box.example.com${GUEST_PATH}/${id}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password }).toString() });
    return { seen, give };
  };

  test("checked for two guests at once with eight more waiting, whatever their links: past that the answer is busy, with no check", async () => {
    const it = setup();
    const links: string[] = [];
    for (let made = 0; made < 6; made++) links.push(await it.made({ password: "bread-and-butter" }));
    const { seen, give } = heldChecks(it);
    const first = links.slice(0, 5).flatMap((id) => [give(id), give(id)]);
    await eventually(() => seen.held.length === 2, 4_000, "two checks in hand");
    const eleventh = await give(links[5]!);
    expect(eleventh.status).toBe(503);
    expect(eleventh.headers.get("retry-after")).toBe("5");
    expect(eleventh.headers.get("set-cookie")).toBeNull();
    expect(seen.checks).toBe(2);
    for (let answered = 0; answered < 10; answered++) {
      await eventually(() => seen.held.length > 0, 4_000, "the next check in hand");
      seen.held.shift()!();
    }
    expect((await Promise.all(first)).map((one) => one.status)).toEqual(Array(10).fill(403));
    expect(seen.checks).toBe(10);
    // With the ten answered there is room again.
    const after = give(links[5]!);
    await eventually(() => seen.held.length > 0, 4_000, "a check in hand again");
    seen.held.shift()!();
    expect((await after).status).toBe(403);
  });

  test("one link has two checks in hand at most, and its guesses waiting out their slow-down keep nobody from another link", async () => {
    const it = setup();
    const [guessed, other] = [await it.made({ password: "bread-and-butter" }), await it.made({ password: "bread-and-butter" })];
    const { seen, give } = heldChecks(it);
    // One wrong answer, and the link's next checks wait.
    expect((await give(guessed, "at-once")).status).toBe(403);
    const guesses = [give(guessed), give(guessed)];
    await eventually(() => seen.slowed.length === 2, 4_000, "two guesses waiting out the link's slow-down");
    const third = await give(guessed, "bread-and-butter");
    expect(third.status).toBe(503);
    expect(third.headers.get("retry-after")).toBe("5");
    expect(seen.checks).toBe(1);
    // The two that wait hold no place a check is made in: two guests of another link are checked meanwhile.
    const guests = [give(other, "bread-and-butter"), give(other, "bread-and-butter")];
    await eventually(() => seen.held.length === 2, 4_000, "another link's two checks in hand");
    for (const done of seen.held.splice(0)) done();
    expect((await Promise.all(guests)).map((one) => one.status)).toEqual([303, 303]);
    // The slow-down over, the guesses are checked in their turn, and the link has room again.
    for (const done of seen.slowed.splice(0)) done();
    await eventually(() => seen.held.length === 2, 4_000, "the two guesses in hand");
    for (const done of seen.held.splice(0)) done();
    expect((await Promise.all(guesses)).map((one) => one.status)).toEqual([403, 403]);
    const right = give(guessed, "bread-and-butter");
    await eventually(() => seen.slowed.length === 1, 4_000, "the next check waiting");
    seen.slowed.shift()!();
    await eventually(() => seen.held.length === 1, 4_000, "the next check in hand");
    seen.held.shift()!();
    expect((await right).status).toBe(303);
  });

  test("a password is eight characters at least and two hundred at most, said in words where it is not", async () => {
    const it = setup();
    for (const password of ["bread", "x".repeat(7), "x".repeat(201), 12345678]) {
      const refused = await it.post("/artifacts/shares", { ...it.at, days: 7, password });
      expect(refused.status, String(password).length.toString()).toBe(422);
      expect(refused.body.plain).toBe("A password is 8 to 200 characters.");
    }
    expect(it.shares.liveOf()).toEqual([]);
    expect(existsSync(join(root, "data/shares")) ? readdirSync(join(root, "data/shares")) : []).toEqual([]);
    for (const password of ["x".repeat(8), "x".repeat(200)]) expect((await it.post("/artifacts/shares", { ...it.at, days: 7, password })).status, String(password.length)).toBe(200);
    // None typed is a link with none.
    expect((await it.post("/artifacts/shares", { ...it.at, days: 7, password: "" })).body.link.password).toBe(false);
  });

  test("a browser sends the password's own form with no origin it can name, and the right password still opens the page", async () => {
    // Read in a browser: under the page's `no-referrer` the form's request says `Origin: null`, and a guest with the
    // right password was shown the page of a link that is not there.
    const it = setup();
    const id = await it.made({ password: "bread-and-butter" });
    for (const origin of ["null", "http://box.example.com", "https://elsewhere.example"]) {
      const right = await it.give(id, "bread-and-butter", { origin });
      expect({ origin, status: right.status, to: right.headers.get("location"), visit: (right.headers.get("set-cookie") ?? "").startsWith("nouride_visit=") }).toEqual({ origin, status: 303, to: `${GUEST_PATH}/${id}`, visit: true });
      const wrong = await it.give(id, "not-it", { origin });
      expect({ origin, status: wrong.status, cookie: wrong.headers.get("set-cookie") }).toEqual({ origin, status: 403, cookie: null });
      expect(await wrong.text()).toContain("That password is not right.");
    }
  });

  test("a body that is no form and one past a kilobyte are not this link's own", async () => {
    const it = setup();
    const id = await it.made({ password: "bread-and-butter" });
    const gone = await whole(await it.open(`${GUEST_PATH}/${"A".repeat(22)}`));
    const json = await it.guest.request(`http://box.example.com${GUEST_PATH}/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"bread-and-butter"}' });
    expect(await whole(json)).toEqual(gone);
    expect(await whole(await it.give(id, "x".repeat(1100)))).toEqual(gone);
    expect(it.waited).toEqual([]);
    // A link with no password has nothing to give one to: sent back to its page, with no cookie.
    const open = await it.made();
    const back = await it.give(open, "anything");
    expect(back.status).toBe(303);
    expect(back.headers.get("set-cookie")).toBeNull();
  });
});

describe("who may make, see and end a link", () => {
  test("a viewer sees an artifact's links and makes or ends none; the audit names a link by a hash, never by itself", async () => {
    const it = setup();
    it.person.role = "operator";
    const id = await it.made({ password: "bread-and-butter" });
    it.person.role = "viewer";
    const seen = await it.listed();
    expect(seen.status).toBe(200);
    expect(seen.body.links.map((one: { id: string }) => one.id)).toEqual([id]);
    expect(seen.body.links[0]).toMatchObject({ createdBy: "mira", files: 5, password: true, opened: 0, lastOpenedAt: null });
    expect((await it.post("/artifacts/shares", { ...it.at, days: 7 })).status).toBe(403);
    expect((await it.post("/artifacts/shares/revoke", { id })).status).toBe(403);
    expect((await it.control.request("/artifacts/shares/all")).status).toBe(403);
    it.person.role = "operator";
    expect((await it.control.request("/artifacts/shares/all")).status).toBe(403);
    expect((await it.post("/artifacts/shares/revoke", { id })).status).toBe(200);
    expect((await it.post("/artifacts/shares/revoke", { id })).status).toBe(404);
    expect((await it.listed()).body.links).toEqual([]);
    expect(audited.map((one) => one.action)).toEqual(["artifact_shared", "artifact_share_revoked"]);
    expect(JSON.stringify(audited)).not.toContain(id);
    expect(audited[0]!.details).toMatchObject({ agent: "nova", path: "artifacts/shop/index.html", days: 7, password: true, files: 5 });
    expect(String(audited[0]!.details!.link)).toMatch(/^[0-9a-f]{12}$/);
  });

  test("an admin sees every live link of the install and ends any; a member ends none of an agent that is off", async () => {
    const it = setup();
    const id = await it.made();
    const all = (await (await it.control.request("/artifacts/shares/all")).json()) as { links: Record<string, unknown>[] };
    expect(all.links).toHaveLength(1);
    expect(all.links[0]).toMatchObject({ id, agent: "nova", path: "artifacts/shop/index.html", title: 'Shop & "till"' });
    // A title is kept to a length, however long the agent wrote it.
    writeFileSync(join(folder, "second.html"), `<!doctype html><title>${"t".repeat(900)}</title>`);
    await it.post("/artifacts/shares", { agent: "nova", path: "artifacts/shop/second.html", days: 1 });
    expect(it.shares.liveOf("nova", "artifacts/shop/second.html")[0]!.title).toBe("t".repeat(120));
    it.agents.nova!.config.enabled = false;
    it.person.role = "operator";
    expect((await it.listed()).status).toBe(403);
    expect((await it.post("/artifacts/shares/revoke", { id })).status).toBe(404);
    it.person.role = "admin";
    expect((await it.post("/artifacts/shares/revoke", { id })).status).toBe(200);
    for (const bad of [null, 7, "", "nope", { id }]) expect((await it.post("/artifacts/shares/revoke", { id: bad })).status).toBe(404);
  });

  test("a link to a page outside the artifacts folder is an admin's to make, to see and to end", async () => {
    const it = setup();
    mkdirSync(join(root, "workspace/private/nova/notes"));
    writeFileSync(join(root, "workspace/private/nova/notes/plan.html"), "<!doctype html><title>Plan</title><p>the plan</p>");
    const plan = { agent: "nova", path: "notes/plan.html" };
    const made = await it.post("/artifacts/shares", { ...plan, days: 7 });
    expect(made.status).toBe(200);
    const id = made.body.link.id as string;
    it.person.role = "operator";
    expect((await it.post("/artifacts/shares", { ...plan, days: 7 })).status).toBe(403);
    expect((await it.listed("agent=nova&path=notes/plan.html")).status).toBe(403);
    const refused = await it.post("/artifacts/shares/revoke", { id });
    expect(refused.status).toBe(404);
    expect(refused.body.plain).toBe("That link is not there any more.");
    expect(it.shares.live(id)).not.toBeNull();
    expect(audited.map((one) => one.action)).toEqual(["artifact_shared"]);
    it.person.role = "admin";
    expect((await it.post("/artifacts/shares/revoke", { id })).status).toBe(200);
    expect(it.shares.live(id)).toBeNull();
  });
});

/** What a guest really gets, through the server every request goes through, with no session at all. */
describe("a guest link on the daemon's own server", () => {
  let web: WebServer | undefined;
  afterEach(async () => {
    await web?.server.stop(true);
    web = undefined;
  });

  test("a guest with no account gets the page and its files under their own policies, nothing of the dashboard's, and no search engine is asked in", async () => {
    const it = setup();
    const id = await it.made();
    const config = parseConfig({});
    config.dashboard.host = "127.0.0.1";
    config.dashboard.port = 0;
    web = bindWebServer(config, Date.now(), { phase: "ready" });
    web.serve({ config, db: { walSizeBytes: () => 0 }, gateways: new Map(), startedAt: Date.now(), configSource: null, status: "ready", agentCount: 0, providerErrors: new Map(), backgroundTimers: [] } as never, {
      mountArtifactGuest: (app) => mountArtifactGuest(app, { shares: it.shares, publicUrl: () => "", agentThere: () => true, now: () => clock }),
    });
    const origin = `http://127.0.0.1:${web.server.port}`;
    const answer = (path: string, headers: Record<string, string> = {}) => fetch(`${origin}${path}`, { redirect: "manual", headers });

    const shell = await answer(`${GUEST_PATH}/${id}`);
    expect(shell.status).toBe(200);
    const policy = shell.headers.get("content-security-policy")!;
    expect(policy).toStartWith("default-src 'none'; script-src 'none'; style-src 'nonce-");
    expect(policy).not.toBe(SECURITY_HEADERS["Content-Security-Policy"]!);
    expect(policy).toContain(`frame-src ${origin}${GUEST_PATH}/${id}/`);
    expect(shell.headers.get("x-frame-options")).toBe("DENY");
    expect(shell.headers.get("x-content-type-options")).toBe("nosniff");
    expect(shell.headers.get("referrer-policy")).toBe("no-referrer");
    expect(shell.headers.get("set-cookie")).toBeNull();

    const frame = it.frameOf(await shell.text());
    const page = await answer(frame, { "sec-fetch-dest": "iframe" });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Fresh bread");
    expect(page.headers.get("content-security-policy")).toStartWith("sandbox allow-scripts; default-src 'none';");
    expect(page.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const file = await answer(frame.replace(/index\.html$/, "lib/app.js"));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-security-policy")).toBe(FILE_POLICY);
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");

    // A link that is not there is the same answer on the wire as well, and none of them a way into the dashboard.
    const wire = async (res: Response) => ({ status: res.status, body: await res.text(), headers: [...res.headers.entries()].filter(([name]) => name !== "date").sort() });
    const [unknown, ended] = [await wire(await answer(`${GUEST_PATH}/${"A".repeat(22)}`)), await it.made({ days: 1 })];
    const [unknownFile, tab] = [await wire(await answer(frame.replace(id, "A".repeat(22)))), await wire(await answer(frame, { "sec-fetch-dest": "document" }))];
    expect(unknown.status).toBe(404);
    expect(unknown.body).toBe(GONE_PAGE);
    expect(tab).toEqual(unknownFile);
    expect(tab.body).toBe(GONE_PAGE);
    const endedFrame = it.frameOf(await (await answer(`${GUEST_PATH}/${ended}`)).text());
    clock += DAY + 1;
    expect(await wire(await answer(`${GUEST_PATH}/${ended}`))).toEqual(unknown);
    expect(await wire(await answer(endedFrame, { "sec-fetch-dest": "iframe" }))).toEqual(unknownFile);
    expect((await answer(`${GUEST_PATH}/`)).status).toBe(404);
    expect((await answer(`${GUEST_PATH}/${id}/../../api/control/status`)).status).not.toBe(200);

    const robots = await answer("/robots.txt");
    expect(robots.status).toBe(200);
    expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");
  });
});
