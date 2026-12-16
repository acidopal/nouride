/**
 * The `share-preview` skill's proxy for one guest link (`content/skills/share-preview/scripts/guest-proxy.mjs`). A quick
 * tunnel forwards a whole port, and a guest link is on the dashboard's: every request through the tunnel reaches the
 * daemon from this machine itself, which is who the daemon trusts most. So the proxy is the only fence, and what is
 * held here is that fence: the one link's page and files pass, and everything else is a 404 that never reaches the
 * daemon, however its path is written.
 *
 * The proxy runs as the skill runs it, a process of its own, before a stand-in daemon that writes down what reaches
 * it. Requests are written on a socket as they are: a client library would tidy the very paths that are tried.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { whichBinary } from "@nouride/runtime";
import { eventually } from "../wait.ts";

const SCRIPT = join(import.meta.dir, "../../../../content/skills/share-preview/scripts/guest-proxy.mjs");
const ID = "ndSuK8HQgMjUOucfPd75Eg";
const OTHER = "AAAAAAAAAAAAAAAAAAAAAA";
const SHELL = `/s/artifacts/${ID}`;
const VISIT = `${SHELL}/lq1x2abcDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstu`;

interface Proxy {
  idOf: (link: unknown) => string | null;
  upstreamOf: (to: string) => { host: string; port: number } | null;
  allowed: (id: string, method: string, target: unknown) => { path: string; shell: boolean } | null;
  headersOn: (headers: Record<string, string | undefined>) => Record<string, string>;
  serve: (options: { id: string; upstream: { host: string; port: number }; lookEvery?: number; onEnd: () => void; log: (words: string) => void }) => Promise<{ port: number; server: { address: () => { address: string } } }>;
}
// By its address, not its name: a script of a skill is no module of this workspace.
const proxy = (await import(pathToFileURL(SCRIPT).href)) as Proxy;

/** The stand-in daemon: every request it was sent, and a link that is there until a test says it ended. */
const reached: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
let linkGone = false;
let daemon: http.Server;
let daemonPort = 0;
let child: ChildProcess;
let port = 0;

beforeAll(async () => {
  daemon = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += String(chunk)));
    req.on("end", () => {
      reached.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      if (linkGone && req.url === SHELL) return void res.writeHead(404).end("gone");
      if (req.method === "POST") return void res.writeHead(303, { location: SHELL, "set-cookie": "nouride_visit=abc; Path=/s; HttpOnly" }).end();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'" }).end(`daemon ${req.url}`);
    });
  });
  await new Promise<void>((ready) => daemon.listen(0, "127.0.0.1", ready));
  daemonPort = (daemon.address() as net.AddressInfo).port;
  child = spawn(whichBinary("node") ?? process.execPath, [SCRIPT, "--link", `https://box.example.com${SHELL}`, "--to", `http://127.0.0.1:${daemonPort}`], { stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  child.stdout!.on("data", (chunk) => (said += String(chunk)));
  await eventually(() => /listening http:\/\/127\.0\.0\.1:(\d+)/.test(said), 10_000, "the proxy listening");
  port = Number(/listening http:\/\/127\.0\.0\.1:(\d+)/.exec(said)![1]);
});
afterAll(() => {
  child?.kill();
  daemon?.close();
});

/** A request written as it is, and the answer's first line with whatever followed. */
function raw(text: string, to = port): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(to, "127.0.0.1");
    let answer = "";
    socket.on("data", (chunk) => (answer += String(chunk)));
    socket.on("close", () => resolve(answer));
    socket.on("error", () => resolve(answer));
    socket.setTimeout(4_000, () => socket.destroy());
    socket.write(text);
  });
}
const TEST = "guest-proxy-test";
const get = (target: string, method = "GET", more = "") => raw(`${method} ${target} HTTP/1.1\r\nHost: words.trycloudflare.com\r\nUser-Agent: ${TEST}\r\n${more}Connection: close\r\n\r\n`);
const status = (answer: string) => answer.split("\r\n")[0] ?? "";
/** What reached the daemon from a test's own requests: the proxy's look at the link is not one. */
const through = () => reached.filter((one) => one.headers["user-agent"] === TEST);

describe("what the proxy takes as the link and the daemon", () => {
  test("the link's id from the link or the id itself, and nothing else", () => {
    expect(proxy.idOf(`https://box.example.com${SHELL}`)).toBe(ID);
    expect(proxy.idOf(`https://box.example.com${SHELL}/?x=1#y`)).toBe(ID);
    expect(proxy.idOf(ID)).toBe(ID);
    for (const not of ["", "https://box.example.com/", `${ID}x`, ID.slice(1), "../../etc/passwd", null]) expect(proxy.idOf(not)).toBeNull();
  });

  test("the daemon is on this machine only, by plain http, with no path of its own", () => {
    expect(proxy.upstreamOf("http://127.0.0.1:18254")).toEqual({ host: "127.0.0.1", port: 18254 });
    expect(proxy.upstreamOf("http://localhost:18254/")).toEqual({ host: "localhost", port: 18254 });
    for (const not of ["http://10.0.0.5:18254", "http://example.com", "https://127.0.0.1:18254", "http://127.0.0.1:18254/api", "http://127.0.0.1:18254/?a=1", "http://127.0.0.1.example.com", "18254", ""]) expect(proxy.upstreamOf(not)).toBeNull();
  });
});

describe("what passes", () => {
  test("the link's page, its password's form, and the files of a visit: each read one way only", () => {
    expect(proxy.allowed(ID, "GET", SHELL)).toEqual({ path: SHELL, shell: true });
    expect(proxy.allowed(ID, "HEAD", SHELL)).toEqual({ path: SHELL, shell: true });
    expect(proxy.allowed(ID, "POST", SHELL)).toEqual({ path: SHELL, shell: true });
    expect(proxy.allowed(ID, "GET", `${VISIT}/index.html`)).toEqual({ path: `${VISIT}/index.html`, shell: false });
    expect(proxy.allowed(ID, "GET", `${VISIT}/lib/chart.umd.min.js`)).toEqual({ path: `${VISIT}/lib/chart.umd.min.js`, shell: false });
    expect(proxy.allowed(ID, "GET", `${VISIT}/data/my%20orders.csv`)).toEqual({ path: `${VISIT}/data/my%20orders.csv`, shell: false });
    // A query is not the daemon's to read here: the path goes on without it.
    expect(proxy.allowed(ID, "GET", `${SHELL}?utm=x`)).toEqual({ path: SHELL, shell: true });
  });

  test("of a request's headers the listed ones, of its cookies the link's own, and where the guest came in set here", () => {
    const on = proxy.headersOn({
      host: "Words.TryCloudflare.com",
      accept: "text/html",
      "user-agent": "x",
      "sec-fetch-dest": "iframe",
      cookie: "nouride_session=SESSION; nouride_visit=lq1x2abc; other=1",
      authorization: "Bearer TOKEN",
      "x-forwarded-host": "evil.example.com",
      "x-forwarded-for": "127.0.0.1",
      "x-forwarded-proto": "http",
      forwarded: "for=127.0.0.1",
      "x-real-ip": "127.0.0.1",
      upgrade: "websocket",
      connection: "upgrade",
    });
    expect(on).toEqual({ accept: "text/html", "user-agent": "x", "sec-fetch-dest": "iframe", cookie: "nouride_visit=lq1x2abc", "x-forwarded-host": "words.trycloudflare.com", "x-forwarded-proto": "https" });
    // A host that is not a host's name is not passed on as one.
    expect(proxy.headersOn({ host: "a b\r\nx: y" })["x-forwarded-host"]).toBeUndefined();
    expect(proxy.headersOn({ cookie: "nouride_session=SESSION" }).cookie).toBeUndefined();
  });

  test("through the running proxy: the page, a file of a visit and the password's form reach the daemon as sent", async () => {
    const before = through().length;
    const page = await get(SHELL, "GET", "Cookie: nouride_session=SESSION; nouride_visit=lq1x2abc\r\nAuthorization: Bearer TOKEN\r\nX-Forwarded-Host: evil.example.com\r\n");
    expect(status(page)).toBe("HTTP/1.1 200 OK");
    expect(page).toContain(`daemon ${SHELL}`);
    // The daemon's own headers come back as it sent them: the page's policy is the daemon's.
    expect(page.toLowerCase()).toContain("content-security-policy: default-src 'none'");
    expect(status(await get(`${VISIT}/lib/app.js`))).toBe("HTTP/1.1 200 OK");
    const form = "password=bread-and-butter";
    const posted = await raw(`POST ${SHELL} HTTP/1.1\r\nHost: words.trycloudflare.com\r\nUser-Agent: ${TEST}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${form.length}\r\nConnection: close\r\n\r\n${form}`);
    expect(status(posted)).toBe("HTTP/1.1 303 See Other");
    expect(posted.toLowerCase()).toContain("set-cookie: nouride_visit=abc");
    const sent = through().slice(before);
    expect(sent.map((one) => `${one.method} ${one.url}`)).toEqual([`GET ${SHELL}`, `GET ${VISIT}/lib/app.js`, `POST ${SHELL}`]);
    expect(sent[0]!.headers.cookie).toBe("nouride_visit=lq1x2abc");
    expect(sent[0]!.headers.authorization).toBeUndefined();
    expect(sent[0]!.headers["x-forwarded-host"]).toBe("words.trycloudflare.com");
    expect(sent[0]!.headers["x-forwarded-proto"]).toBe("https");
    expect(sent[2]!.body).toBe(form);
  });
});

/** Each a way to ask for something that is not this link's, by a path a proxy and a server could read differently. */
const NOT_THE_LINK = [
  "/",
  "/dashboard/",
  "/api/health",
  "/api/control/status",
  "/mcp/agent",
  "/robots.txt",
  "/s/artifacts",
  "/s/artifacts/",
  `/s/artifacts/${OTHER}`,
  `/s/artifacts/${OTHER}/visit/index.html`,
  `${SHELL}x`,
  `${SHELL}/`,
  `${SHELL}/../${OTHER}`,
  `${SHELL}/../../../mcp/agent`,
  `${SHELL}/visit/../../../../api/control/status`,
  `${SHELL}/%2e%2e/%2e%2e/%2e%2e/mcp/agent`,
  `${SHELL}/%2E%2E/%2E%2E/%2E%2E/mcp/agent`,
  `${SHELL}/.%2e/.%2e/.%2e/mcp/agent`,
  `${SHELL}/..%2f..%2f..%2fmcp%2fagent`,
  `${SHELL}/..%5c..%5c..%5cmcp%5cagent`,
  `${SHELL}/..\\..\\..\\mcp\\agent`,
  `${SHELL}//mcp/agent`,
  // A dot alone is a step too: a server that tidies it reads another path than the one sent.
  `${SHELL}/./visit/index.html`,
  `${VISIT}/.`,
  `${VISIT}/./`,
  // Characters a file's address here is never written with, which a server or a shell may read as its own.
  `${VISIT}/a:b`,
  `${VISIT}/a,b`,
  `${VISIT}/$(id)`,
  `${VISIT}/a=b&c`,
  `${VISIT}/@evil.example.com`,
  `${VISIT}/a*`,
  `//evil.example.com${SHELL}`,
  `${SHELL};/../../../mcp/agent`,
  `${SHELL}/visit;x=1/index.html`,
  `${SHELL}/visit/%00`,
  `${SHELL}/visit/a%252e%252e/b`.replace("%252e%252e", ".."),
  `${SHELL}#/../../mcp/agent`,
  `/S/ARTIFACTS/${ID}`,
  `/s/artifacts/${ID}%2f..%2f..%2fmcp%2fagent`,
  `http://127.0.0.1${SHELL}`,
  `http://127.0.0.1/mcp/agent`,
  `http://evil.example.com${SHELL}`,
  "*",
];

describe("what does not pass", () => {
  test("no path but the link's own, however it is written: none is forwarded", () => {
    for (const target of NOT_THE_LINK) expect(proxy.allowed(ID, "GET", target), target).toBeNull();
    for (const not of [undefined, null, 7, ""]) expect(proxy.allowed(ID, "GET", not)).toBeNull();
  });

  test("the page takes GET, HEAD and POST, a file GET and HEAD: no other method", () => {
    for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS", "TRACE", "CONNECT", "get", ""]) expect(proxy.allowed(ID, method, SHELL), method).toBeNull();
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) expect(proxy.allowed(ID, method, `${VISIT}/index.html`), method).toBeNull();
  });

  test("through the running proxy: each is a 404 there, and the daemon never hears of it", async () => {
    const before = through().length;
    for (const target of NOT_THE_LINK) {
      const answer = await get(target);
      // A target the proxy's own server cannot read as a request is refused before any of this: 400, and no further.
      expect(["HTTP/1.1 404 Not Found", "HTTP/1.1 400 Bad Request"], target).toContain(status(answer));
      expect(answer, target).not.toContain("daemon ");
    }
    for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) expect(status(await get(SHELL, method)), method).toBe("HTTP/1.1 404 Not Found");
    expect(status(await get(`${VISIT}/index.html`, "POST", "Content-Type: application/x-www-form-urlencoded\r\nContent-Length: 0\r\n"))).toBe("HTTP/1.1 404 Not Found");
    expect(through().slice(before)).toEqual([]);
  }, 60_000);

  test("a WebSocket, a tunnel through it, a form that is not the password's: 404, and nothing forwarded", async () => {
    const before = through().length;
    const upgrade = await get(SHELL, "GET", "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n");
    expect(status(upgrade)).toBe("HTTP/1.1 404 Not Found");
    expect(status(await raw(`CONNECT 127.0.0.1:${daemonPort} HTTP/1.1\r\nHost: 127.0.0.1:${daemonPort}\r\nUser-Agent: ${TEST}\r\n\r\n`))).toBe("HTTP/1.1 404 Not Found");
    const post = (headers: string, body: string) => raw(`POST ${SHELL} HTTP/1.1\r\nHost: words.trycloudflare.com\r\nUser-Agent: ${TEST}\r\n${headers}Connection: close\r\n\r\n${body}`);
    // Not a form; a form too long; a body of no stated length; a GET that carries one.
    expect(status(await post('Content-Type: application/json\r\nContent-Length: 2\r\n', "{}"))).toBe("HTTP/1.1 404 Not Found");
    expect(status(await post(`Content-Type: application/x-www-form-urlencoded\r\nContent-Length: 1025\r\n`, `password=${"x".repeat(1016)}`))).toBe("HTTP/1.1 404 Not Found");
    expect(status(await post("Content-Type: application/x-www-form-urlencoded\r\nTransfer-Encoding: chunked\r\n", "9\r\npassword=\r\n0\r\n\r\n"))).toBe("HTTP/1.1 404 Not Found");
    expect(status(await get(SHELL, "GET", "Content-Length: 3\r\n") )).toBe("HTTP/1.1 404 Not Found");
    expect(through().slice(before)).toEqual([]);
  });
});

describe("where it listens, and when it ends", () => {
  test("on this machine only, and it ends by itself once the link opens nothing", async () => {
    const said: string[] = [];
    let ended = false;
    const second = await proxy.serve({ id: ID, upstream: { host: "127.0.0.1", port: daemonPort }, lookEvery: 30, onEnd: () => (ended = true), log: (words) => void said.push(words) });
    expect(second.server.address().address).toBe("127.0.0.1");
    // While the link opens, it stays.
    await eventually(() => reached.filter((one) => one.url === SHELL && one.headers["user-agent"] === undefined).length >= 3, 3_000, "the link looked at again");
    expect(ended).toBe(false);
    linkGone = true;
    try {
      await eventually(() => ended, 3_000, "the proxy ended");
    } finally {
      linkGone = false;
    }
    expect(said).toEqual(["The link opens nothing any more: the proxy has stopped. Close the tunnel."]);
    expect(await raw(`GET ${SHELL} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, second.port)).toBe("");
  });
});
