/**
 * The policy an agent's page is served under, by how it is served (`artifact-policy.ts`), and the one handler that
 * serves a folder's files (`artifact-folder.ts`): the folder as the page's only source in each way, the daemon's own
 * API and the web in no list, only the engine's script in Edit; each thing that leaves a folder refused; a file sent
 * as the type its name says; a ticket nobody guessed opening nothing.
 *
 * What a browser then does with the policy is not judged here: a real one is run against it (the release's evidence).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { agentFolder, FILE_MAX, FOLDER_PATH, folderOf, mountArtifactFiles, openFolder, PAGE_MAX, partsOf, restOf, servedType, serveFile, type Opened } from "@/modules/web/control/artifact-folder.ts";
import { FILE_POLICY, folderSources, pagePolicy } from "@/modules/web/control/artifact-policy.ts";
import { PREVIEW_CSP } from "@/modules/web/control/routes/preview.ts";

const KEY = "sk-live-0123456789abcdef";
const FOLDER = ["http://box.test:18254/artifact/abc/", "https://box.test:18254/artifact/abc/"];
const directive = (policy: string, name: string) => policy.split("; ").find((one) => one.startsWith(`${name} `))?.slice(name.length + 1) ?? null;

describe("the policy, by how a page is served", () => {
  test("in every way the page is nobody, sends no form, keeps its base, and only this address frames it", () => {
    for (const policy of [pagePolicy("preview", FOLDER), pagePolicy("guest", FOLDER), pagePolicy("edit", FOLDER, "ab".repeat(24)), pagePolicy("preview")]) {
      expect(["allow-scripts", "allow-scripts allow-downloads"]).toContain(directive(policy, "sandbox")!);
      expect(policy).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-modals/);
      expect(directive(policy, "default-src")).toBe("'none'");
      expect(directive(policy, "form-action")).toBe("'none'");
      expect(directive(policy, "base-uri")).toBe("'none'");
      expect(directive(policy, "frame-ancestors")).toBe("'self'");
    }
  });

  test("a page of a folder may save a file, in Preview and to a guest; under Edit, and with no folder, nothing is saved", () => {
    expect(directive(pagePolicy("preview", FOLDER), "sandbox")).toBe("allow-scripts allow-downloads");
    expect(directive(pagePolicy("guest", FOLDER), "sandbox")).toBe("allow-scripts allow-downloads");
    expect(directive(pagePolicy("edit", FOLDER, "ab".repeat(24)), "sandbox")).toBe("allow-scripts");
    expect(directive(pagePolicy("preview"), "sandbox")).toBe("allow-scripts");
  });

  test("Preview and a guest: the page's own folder is the one source of scripts, styles, pictures, fonts, sound and fetches", () => {
    for (const how of ["preview", "guest"] as const) {
      const policy = pagePolicy(how, FOLDER);
      expect(directive(policy, "script-src")).toBe(`'unsafe-inline' ${FOLDER.join(" ")}`);
      expect(directive(policy, "style-src")).toBe(`'unsafe-inline' ${FOLDER.join(" ")}`);
      for (const name of ["img-src", "font-src", "media-src"]) expect(directive(policy, name), name).toBe(`data: ${FOLDER.join(" ")}`);
      expect(directive(policy, "connect-src")).toBe(FOLDER.join(" "));
    }
    expect(pagePolicy("guest", FOLDER)).toBe(pagePolicy("preview", FOLDER));
  });

  test("the daemon's own address is in no list: never 'self', a scheme alone, or a host without the folder's path", () => {
    for (const policy of [pagePolicy("preview", FOLDER), pagePolicy("edit", FOLDER, "ab".repeat(24))]) {
      const sources = policy
        .split("; ")
        .filter((one) => !one.startsWith("frame-ancestors ") && !one.startsWith("sandbox "))
        .flatMap((one) => one.split(" ").slice(1));
      for (const source of sources) expect(["'none'", "'unsafe-inline'", "data:", ...FOLDER, `'nonce-${"ab".repeat(24)}'`], source).toContain(source);
    }
  });

  test("Edit: only the engine's script, by its nonce; nothing fetched; the folder's styles, pictures and fonts still", () => {
    const policy = pagePolicy("edit", FOLDER, "ab".repeat(24));
    expect(directive(policy, "script-src")).toBe(`'nonce-${"ab".repeat(24)}'`);
    expect(directive(policy, "connect-src")).toBe("'none'");
    expect(directive(policy, "style-src")).toBe(`'unsafe-inline' ${FOLDER.join(" ")}`);
    expect(directive(policy, "img-src")).toBe(`data: ${FOLDER.join(" ")}`);
    expect(() => pagePolicy("edit", FOLDER)).toThrow();
    expect(() => pagePolicy("edit", FOLDER, "x'; script-src *")).toThrow();
  });

  test("a page with no folder reaches nothing, and that is the preview's policy", () => {
    expect(PREVIEW_CSP).toBe(pagePolicy("preview"));
    expect(directive(PREVIEW_CSP, "connect-src")).toBe("'none'");
    expect(directive(PREVIEW_CSP, "script-src")).toBe("'unsafe-inline'");
    expect(directive(PREVIEW_CSP, "img-src")).toBe("data:");
  });

  test("nothing else in the web server builds a policy for a page", () => {
    const under = join(import.meta.dir, "../../src/modules/web");
    const files = (readdirSync(under, { recursive: true }) as string[]).filter((name) => name.endsWith(".ts"));
    const builds = files.filter((name) => /sandbox allow-scripts"|PREVIEW_CSP\.replace|\.replace\("script-src/.test(readFileSync(join(under, name), "utf8")));
    expect(builds).toEqual(["control/artifact-policy.ts"]);
  });
});

describe("a folder's address in a policy", () => {
  const asked = (headers: Record<string, string>, url = "http://127.0.0.1:18254/artifact/abc/index.html") => new Request(url, { headers });

  test("the folder's path at each host the browser may have used: the proxy's, the request's own and public_url's", () => {
    expect(folderSources(asked({ host: "box.test:18254" }), "", "/artifact/abc/")).toEqual(["http://box.test:18254/artifact/abc/", "https://box.test:18254/artifact/abc/", "http://127.0.0.1:18254/artifact/abc/", "https://127.0.0.1:18254/artifact/abc/"]);
    const proxied = folderSources(asked({ host: "127.0.0.1:18254", "x-forwarded-host": "Agents.Example.com, inner" }), "https://nouride.example.org/", "/artifact/abc/");
    expect(proxied).toContain("https://agents.example.com/artifact/abc/");
    expect(proxied).toContain("https://nouride.example.org/artifact/abc/");
  });

  test("a host that is not one writes nothing into the policy, and a path that is not a folder's gives none", () => {
    for (const host of ["evil.test; script-src *", "evil.test 'unsafe-eval'", "*,evil.test", "a/b", "*", "*.test", "[::1]:18254", ""]) {
      const sources = folderSources(asked({ "x-forwarded-host": host }), "", "/artifact/abc/");
      expect(sources, host).toEqual(["http://127.0.0.1:18254/artifact/abc/", "https://127.0.0.1:18254/artifact/abc/"]);
    }
    for (const path of ["/artifact/abc", "/", "/artifact/a b/", "/artifact/abc/;x/", "artifact/abc/"]) expect(folderSources(asked({}), "", path), path).toEqual([]);
  });
});

describe("what an address names in a folder", () => {
  test("each part decoded once and held to a file's name: `..`, an encoded `..` or slash, an empty part and an absolute path name nothing", () => {
    expect(partsOf("index.html")).toEqual(["index.html"]);
    expect(partsOf("lib/chart.umd.min.js")).toEqual(["lib", "chart.umd.min.js"]);
    expect(partsOf("data/my%20orders.json")).toEqual(["data", "my orders.json"]);
    for (const rest of ["", "..", "../index.html", "lib/../../x", "%2e%2e/x", "lib/%2E%2E/x", "..%2f..%2fdata%2fsecret.txt", "lib%2f..%2f..%2fx", "/etc/passwd", "//etc/passwd", "lib//x.js", "lib/", "./x", "a%5cb", "a%00b", "%", "%zz"]) expect(partsOf(rest), rest).toBeNull();
    // Decoded once: what was encoded twice is a file's odd name, not a way out.
    expect(partsOf("%252e%252e")).toEqual(["%2e%2e"]);
  });

  test("the rest of an address is read as it was sent, not after its `..` was folded away", () => {
    expect(restOf("http://box.test/artifact/abc/lib/x.js?v=1#top", "/artifact/abc/")).toBe("lib/x.js");
    expect(restOf("http://box.test/artifact/abc/../../api/control/users", "/artifact/abc/")).toBe("../../api/control/users");
    expect(restOf("http://box.test/api/control/users", "/artifact/abc/")).toBeNull();
  });
});

let root: string;
let folder: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "artifact-policy-"));
  folder = join(root, "workspace/private/nova/artifacts/shop");
  mkdirSync(join(folder, "lib"), { recursive: true });
  mkdirSync(join(folder, "data"));
  mkdirSync(join(root, "workspace/private/nova/notes"), { recursive: true });
  mkdirSync(join(root, "workspace/private/nova/artifacts/other"));
  writeFileSync(join(folder, "index.html"), `<!doctype html><title>Shop</title><link rel="stylesheet" href="lib/site.css"><p>Key: ${KEY}</p><script src="lib/chart.umd.min.js"></script><script>fetch('data/orders.json')</script>`);
  writeFileSync(join(folder, "second.html"), "<p>the second page</p>");
  writeFileSync(join(folder, "lib/chart.umd.min.js"), 'var chart={password:"hunter2hunter2"};');
  writeFileSync(join(folder, "lib/site.css"), "p{color:red}");
  writeFileSync(join(folder, "data/orders.json"), JSON.stringify({ orders: 3, key: KEY }));
  writeFileSync(join(folder, "data/orders.csv"), "id,total\n1,10\n");
  writeFileSync(join(folder, "logo.png"), new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  writeFileSync(join(folder, "font.woff2"), new Uint8Array([119, 79, 70, 50]));
  writeFileSync(join(folder, "evil.png"), "<script>alert(1)</script>");
  writeFileSync(join(folder, "notes.xyz"), "an unknown kind");
  writeFileSync(join(folder, ".env"), "TOKEN=1");
  writeFileSync(join(root, "workspace/private/nova/notes/report.html"), "<p>a report</p>");
  writeFileSync(join(root, "workspace/private/nova/notes/beside.json"), '{"beside":true}');
  writeFileSync(join(root, "workspace/private/nova/artifacts/other/index.html"), "<p>another artifact</p>");
  writeFileSync(join(root, "secret.txt"), "the daemon's own");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const place = (path = "artifacts/shop/index.html") => {
  const parts = path.split("/");
  return { ok: true as const, agent: "nova", under: join(root, "workspace/private/nova"), path, folder: parts.slice(0, -1).join("/"), name: parts.at(-1)!, kind: "html" as const };
};
const opened = (how: Opened["how"] = "preview", path?: string, by = "session:one"): Opened => ({ folder: agentFolder(place(path)), how, by, known: () => ({ SHOP_KEY: KEY }), ...(how === "edit" ? { channel: "c".repeat(24) } : {}) });
const served = (rest: string, how: Opened["how"] = "preview", path?: string) => serveFile(opened(how, path), rest, FOLDER);

describe("one handler serves a folder's files", () => {
  test("the page under its way's policy with its folder as the source, a stored secret hidden, kept by no cache", async () => {
    const page = await served("index.html");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("content-security-policy")).toBe(pagePolicy("preview", FOLDER));
    expect(page.headers.get("cache-control")).toContain("no-store");
    const html = await page.text();
    expect(html).toContain('<script src="lib/chart.umd.min.js"></script>');
    expect(html).not.toContain(KEY);
    expect((await served("index.html", "guest")).headers.get("content-security-policy")).toBe(pagePolicy("guest", FOLDER));
    // Another page of the folder is a page too: a link between them is followed.
    expect(await (await served("second.html")).text()).toContain("the second page");
  });

  test("for editing: the engine's script first by a fresh nonce, the page's own scripts under a policy that runs none", async () => {
    const page = await served("index.html", "edit");
    const policy = page.headers.get("content-security-policy")!;
    const nonce = /script-src 'nonce-([0-9a-f]{48})';/.exec(policy)?.[1];
    expect(policy).toBe(pagePolicy("edit", FOLDER, nonce));
    const html = await page.text();
    expect(html).toStartWith(`<!doctype html>\n<script nonce="${nonce}">(function(){var CH="${"c".repeat(24)}";`);
    expect(html).toContain('<link rel="stylesheet" href="lib/site.css">');
    expect(html).toContain('<script src="lib/chart.umd.min.js"></script>');
    expect((await served("index.html", "edit")).headers.get("content-security-policy")).not.toBe(policy);
  });

  test("each file as the type its name says, under a policy that runs nothing, readable by the page that fetched it", async () => {
    const types: Record<string, string> = {
      "lib/chart.umd.min.js": "text/javascript; charset=utf-8",
      "lib/site.css": "text/css; charset=utf-8",
      "data/orders.json": "application/json; charset=utf-8",
      "data/orders.csv": "text/csv; charset=utf-8",
      "logo.png": "image/png",
      "font.woff2": "font/woff2",
      // Markup named as a picture is sent as a picture, and what the server's table adds holds a browser to that.
      "evil.png": "image/png",
    };
    for (const [rest, type] of Object.entries(types)) {
      const file = await served(rest);
      expect(file.status, rest).toBe(200);
      expect(file.headers.get("content-type"), rest).toBe(type);
      expect(file.headers.get("content-security-policy"), rest).toBe(FILE_POLICY);
      expect(file.headers.get("access-control-allow-origin"), rest).toBe("*");
      expect(file.headers.get("access-control-allow-credentials"), rest).toBeNull();
      expect(file.headers.get("set-cookie"), rest).toBeNull();
      expect(file.headers.get("cache-control"), rest).toContain("no-store");
    }
    expect(FILE_POLICY).toStartWith("sandbox;");
    expect(new Uint8Array(await (await served("logo.png")).arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  });

  test("a stored secret in a data file is hidden by its value, and a library's own code is left as it is", async () => {
    const data = await (await served("data/orders.json")).text();
    expect(data).not.toContain(KEY);
    expect(data).toContain('"orders":3');
    expect(await (await served("lib/chart.umd.min.js")).text()).toBe('var chart={password:"hunter2hunter2"};');
  });

  test("what leaves the folder is refused: `..`, an encoded `..`, an absolute path, a link out, a link at all, a hidden name, another artifact", async () => {
    symlinkSync(join(root, "secret.txt"), join(folder, "data/out.txt"));
    symlinkSync(join(root, "workspace/private/nova/notes"), join(folder, "notes"));
    symlinkSync(join(folder, "data/orders.json"), join(folder, "data/inside.json"));
    for (const rest of ["../other/index.html", "..%2fother%2findex.html", "%2e%2e/other/index.html", "lib/../../other/index.html", "/etc/passwd", `${root}/secret.txt`, "data/out.txt", "notes/report.html", "notes/beside.json", "data/inside.json", ".env", "data", "gone.json"]) {
      const answer = await served(rest);
      expect(answer.status, rest).toBe(404);
      expect(answer.headers.get("content-security-policy"), rest).toBe(FILE_POLICY);
      expect(answer.headers.get("access-control-allow-origin"), rest).toBeNull();
      const said = await answer.text();
      expect(said, rest).toContain("That file is not there.");
      expect(said, rest).not.toMatch(/the daemon's own|a report|another artifact|TOKEN/);
    }
  });

  test("a page that is not in a folder of its own under artifacts/ is a folder of that one page", async () => {
    expect(await (await served("report.html", "preview", "notes/report.html")).text()).toContain("a report");
    expect((await served("beside.json", "preview", "notes/report.html")).status).toBe(404);
  });

  test("a library past a page's size is served; a file past a file's is refused in words, and so is a page past a page's", async () => {
    writeFileSync(join(folder, "lib/big.js"), `/*${"x".repeat(PAGE_MAX + 1024)}*/`);
    const library = await served("lib/big.js");
    expect(library.status).toBe(200);
    expect((await library.text()).length).toBe(PAGE_MAX + 1024 + 4);
    writeFileSync(join(folder, "data/huge.mp4"), new Uint8Array(FILE_MAX + 1));
    const huge = await served("data/huge.mp4");
    expect(huge.status).toBe(413);
    expect(await huge.text()).toContain("a file of an artifact is at most 25 MB");
    writeFileSync(join(folder, "long.html"), "x".repeat(PAGE_MAX + 1));
    const long = await served("long.html");
    expect(long.status).toBe(413);
    expect(await long.text()).toContain("This page is too large to open here.");
  });
});

describe("a folder is opened by a ticket in its address", () => {
  const web = () => {
    const app = new Hono();
    mountArtifactFiles(app, () => "https://nouride.example.org");
    return app;
  };

  test("the ticket's address serves the folder with no cookie asked, names that address in the page's policy, and no other ticket opens it", async () => {
    const ticket = openFolder(opened());
    expect(ticket).toMatch(/^[0-9a-f]{64}$/);
    expect(openFolder(opened())).not.toBe(ticket);
    const page = await web().request(`${FOLDER_PATH}/${ticket}/index.html`, { headers: { "sec-fetch-dest": "iframe" } });
    expect(page.status).toBe(200);
    expect(directive(page.headers.get("content-security-policy")!, "connect-src")).toBe(`http://localhost${FOLDER_PATH}/${ticket}/ https://localhost${FOLDER_PATH}/${ticket}/ http://nouride.example.org${FOLDER_PATH}/${ticket}/ https://nouride.example.org${FOLDER_PATH}/${ticket}/`);
    expect((await web().request(`${FOLDER_PATH}/${ticket}/data/orders.json`)).status).toBe(200);
    for (const other of ["0".repeat(64), ticket.slice(0, 63), `${ticket}0`, "..", ""]) {
      const answer = await web().request(`${FOLDER_PATH}/${other}/index.html`, { headers: { "sec-fetch-dest": "iframe" } });
      expect(answer.status, other).toBe(404);
    }
  });

  test("a page answers only a frame, however its name is written in the address; a file of the folder is nobody's page", async () => {
    const ticket = openFolder(opened());
    writeFileSync(join(root, "workspace/private/nova/artifacts/shop/UPPER.HTM"), "<p>shouted</p>");
    // The name as the reader decodes it decides: `index.%68tml` was a page to the reader and no page to the check.
    for (const name of ["index.html", "index.%68tml", "index.ht%6Dl", "%69ndex.html", "UPPER.HTM", "UPPER.%48TM"]) {
      for (const dest of ["document", "empty", "script", "image", "object", "embed"]) {
        const tab = await web().request(`${FOLDER_PATH}/${ticket}/${name}`, { headers: { "sec-fetch-dest": dest } });
        expect({ name, dest, status: tab.status }).toEqual({ name, dest, status: 404 });
        expect(tab.headers.get("content-security-policy")).toBe(FILE_POLICY);
        expect(await tab.text()).not.toContain("shop");
      }
      expect((await web().request(`${FOLDER_PATH}/${ticket}/${name}`, { headers: { "sec-fetch-dest": "iframe" } })).status, name).toBe(200);
    }
    // A browser says what a request is for only to an address it trusts: one that says nothing is served, as before.
    expect((await web().request(`${FOLDER_PATH}/${ticket}/index.html`)).status).toBe(200);
    expect((await web().request(`${FOLDER_PATH}/${ticket}/data/orders.json`, { headers: { "sec-fetch-dest": "document" } })).headers.get("content-security-policy")).toBe(FILE_POLICY);
  });

  test("a file the page sent its own frame to is sent to be saved, wherever it lies in the folder; the dashboard's frame and a page's loads are not", async () => {
    const ticket = openFolder(opened());
    const ask = (rest: string, headers: Record<string, string>) => web().request(`${FOLDER_PATH}/${ticket}/${rest}`, { headers });
    for (const rest of ["data/orders.json", "lib/site.css", "logo.png"]) {
      const saved = await ask(rest, { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" });
      expect(saved.status, rest).toBe(200);
      expect(saved.headers.get("content-disposition"), rest).toBe(`attachment; filename*=UTF-8''${rest.split("/").at(-1)}`);
      expect(saved.headers.get("content-security-policy"), rest).toBe(FILE_POLICY);
    }
    const notSaved: Record<string, string>[] = [{ "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin" }, { "sec-fetch-dest": "image", "sec-fetch-site": "cross-site" }, { "sec-fetch-dest": "empty", "sec-fetch-site": "cross-site" }, {}];
    for (const headers of notSaved) {
      expect((await ask("logo.png", headers)).headers.get("content-disposition"), JSON.stringify(headers)).toBeNull();
    }
    // A page is still a page: the page's link to another of its pages draws it.
    const next = await ask("second.html", { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" });
    expect(next.status).toBe(200);
    expect(next.headers.get("content-disposition")).toBeNull();
  });

  test("nothing under a ticket's address answers with a redirect, which would widen the page's policy to the whole host", async () => {
    const ticket = openFolder(opened());
    const asked = ["index.html", "index.%68tml", "second.html", "", "/", "data", "data/", "lib/", "../shop/index.html", "%2e%2e/index.html", "index.html/", "nothing.html", "data/orders.json", "INDEX.HTML"];
    for (const rest of asked) {
      for (const dest of ["document", "iframe", "empty", "script", undefined]) {
        const answer = await web().request(`${FOLDER_PATH}/${ticket}/${rest}`, { ...(dest ? { headers: { "sec-fetch-dest": dest } } : {}), redirect: "manual" });
        expect({ rest, dest, redirect: answer.status >= 300 && answer.status < 400 }).toEqual({ rest, dest, redirect: false });
        expect(answer.headers.get("location")).toBeNull();
      }
    }
    expect((await web().request(`${FOLDER_PATH}/${"0".repeat(64)}/index.html`, { headers: { "sec-fetch-dest": "document" }, redirect: "manual" })).status).toBe(404);
  });

  test("only a file whose name says a type a page uses is served: anything else would be a download from this address", async () => {
    const folder = join(root, "workspace/private/nova/artifacts/shop");
    for (const name of ["setup.exe", "app.apk", "notes", "archive.zip", "run.sh", "page.php", "lib/tool.wasm"]) {
      writeFileSync(join(folder, name), "bytes");
      const answer = await served(name);
      expect({ name, status: answer.status }).toEqual({ name, status: 404 });
      expect(answer.headers.get("content-type")).not.toContain("octet-stream");
    }
    for (const name of ["index.html", "lib/chart.umd.min.js", "data/orders.json", "logo.png"]) expect(servedType(name), name).toBe(true);
    expect(servedType("setup.exe")).toBe(false);
    expect(servedType("LICENSE")).toBe(false);
  });

  test("a ticket ends: after twelve hours it opens nothing, however much it was used", () => {
    const at = Date.UTC(2030, 0, 1);
    const hour = 60 * 60 * 1000;
    const ticket = openFolder(opened(), at);
    for (let used = 1; used < 12; used++) expect(folderOf(ticket, at + used * hour), `hour ${used}`).not.toBeNull();
    expect(folderOf(ticket, at + 12 * hour - 1)).not.toBeNull();
    expect(folderOf(ticket, at + 12 * hour)).toBeNull();
  });

  test("a ticket nobody uses ends sooner: two hours after it last gave a file", () => {
    const at = Date.UTC(2030, 0, 1);
    const hour = 60 * 60 * 1000;
    const left = openFolder(opened(), at);
    expect(folderOf(left, at + 2 * hour)).toBeNull();
    // Ended, it stays ended: asked again a moment earlier in time it opens nothing.
    expect(folderOf(left, at + 1)).toBeNull();
    const used = openFolder(opened(), at);
    expect(folderOf(used, at + hour)).not.toBeNull();
    expect(folderOf(used, at + 3 * hour - 1)).not.toBeNull();
    expect(folderOf(used, at + 5 * hour)).toBeNull();
  });

  test("a ticket stands only while its opener still may: asked at every file, and ended for good at the first no", async () => {
    let may = true;
    const asked: number[] = [];
    const ticket = openFolder({ ...opened(), still: () => (asked.push(1), may) });
    expect((await web().request(`${FOLDER_PATH}/${ticket}/data/orders.json`)).status).toBe(200);
    expect((await web().request(`${FOLDER_PATH}/${ticket}/lib/chart.umd.min.js`)).status).toBe(200);
    expect(asked.length).toBe(2);
    may = false;
    const after = await web().request(`${FOLDER_PATH}/${ticket}/data/orders.json`);
    expect(after.status).toBe(404);
    expect(await after.text()).not.toContain("orders");
    // Signed in again, the old address is still nothing: a new one is opened by a request that is checked.
    may = true;
    expect((await web().request(`${FOLDER_PATH}/${ticket}/data/orders.json`)).status).toBe(404);
  });

  test("one opener's tickets never push out another's: past two hundred, their own oldest goes", () => {
    const at = Date.UTC(2030, 0, 1);
    const theirs = openFolder(opened("preview", undefined, "session:two"), at);
    const first = openFolder(opened("preview", undefined, "session:greedy"), at);
    const second = openFolder(opened("preview", undefined, "session:greedy"), at);
    for (let n = 0; n < 198; n++) openFolder(opened("preview", undefined, "session:greedy"), at);
    expect(folderOf(first, at)).not.toBeNull();
    const last = openFolder(opened("preview", undefined, "session:greedy"), at);
    expect(folderOf(first, at)).toBeNull();
    expect(folderOf(second, at)).not.toBeNull();
    expect(folderOf(last, at)).not.toBeNull();
    for (let n = 0; n < 2500; n++) openFolder(opened("preview", undefined, "session:greedy"), at);
    expect(folderOf(theirs, at)).not.toBeNull();
  });
});
