#!/usr/bin/env node
// A small proxy for ONE guest link of an artifact, to stand between a tunnel and Nouride's own web server.
//
// A quick tunnel forwards a whole port, and the port a guest link is on is the dashboard's: put before the tunnel
// as it is, it would put the sign-in page and every route of the daemon on the internet, arriving from 127.0.0.1.
// This passes the one link's page and that page's files, and answers 404 to everything else.
//
//   node guest-proxy.mjs --link <the link, or its id> --to http://127.0.0.1:<dashboard port> [--port 0] [--hours 24]
//
// It prints the address it listens on (127.0.0.1 only); the tunnel is pointed at that. It ends by itself when the
// link opens nothing any more (ended or revoked: looked at once a minute) and after `--hours` at the latest.
//
// What it lets through:
//   GET, HEAD  /s/artifacts/<id>            the page around the artifact (or its password's form)
//   POST       /s/artifacts/<id>            the password, a form of at most 1 KB
//   GET, HEAD  /s/artifacts/<id>/<visit>/…  the artifact's page and the files of its folder
// A path is taken only as it was sent: anything a server or a proxy may read two ways (an escaped dot, slash or
// backslash, `..`, `//`, `;`, a whole address in place of a path) is a 404 here, before the daemon reads it.
// No WebSocket. Of the request's headers only the listed ones go on, and of its cookies only the link's own.

import http from "node:http";

const ID = /^[A-Za-z0-9_-]{22}$/;
const PREFIX = "/s/artifacts/";
const PATH_CHARS = /^[A-Za-z0-9._~%\-/]+$/;
const TWO_WAYS = /%2e|%2f|%5c|%00|\\|\.\.|\/\/|;/i;
const HOST = /^[a-z0-9.-]{1,253}(:[0-9]{1,5})?$/;
const PASS_ON = ["accept", "accept-language", "user-agent", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "origin", "content-type", "content-length", "if-none-match", "range"];
const VISIT_COOKIE = /(?:^|;\s*)(nouride_visit=[A-Za-z0-9_-]{1,80})(?=;|$)/;
const FORM_MAX = 1024;

function fail(words) {
  console.error(words);
  process.exit(2);
}

function options(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    if (!name?.startsWith("--") || argv[i + 1] === undefined) fail(`Not understood: ${name ?? ""}. See the top of this file.`);
    out[name.slice(2)] = argv[i + 1];
  }
  return out;
}

/** The link's id, from the id itself or from the link's whole address. */
export function idOf(link) {
  const last = String(link ?? "").split(/[?#]/)[0].replace(/\/+$/, "").split("/").at(-1) ?? "";
  return ID.test(last) ? last : null;
}

/** Where the daemon is: this machine only. */
export function upstreamOf(to) {
  let url;
  try {
    url = new URL(to);
  } catch {
    return null;
  }
  const here = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  return here && url.protocol === "http:" && url.pathname === "/" && !url.search ? { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80) } : null;
}

/**
 * What a request may be, for the link `id`: the path to forward, or null for a 404. `target` is the request's target
 * exactly as it arrived.
 */
export function allowed(id, method, target) {
  if (typeof target !== "string") return null;
  const path = target.split("?")[0];
  if (!PATH_CHARS.test(path) || TWO_WAYS.test(path) || target.includes("#")) return null;
  // Read as a browser and a server would: a path that reads as another one is not passed.
  let read;
  try {
    read = new URL(path, "http://guest.invalid");
  } catch {
    return null;
  }
  if (read.host !== "guest.invalid" || read.pathname !== path) return null;
  const shell = `${PREFIX}${id}`;
  if (path === shell) return method === "GET" || method === "HEAD" || method === "POST" ? { path, shell: true } : null;
  if (!path.startsWith(`${shell}/`) || path.length === shell.length + 1) return null;
  return method === "GET" || method === "HEAD" ? { path, shell: false } : null;
}

/** The headers that go on to the daemon: the listed ones, the link's own cookie, and where the guest came in. */
export function headersOn(headers) {
  const out = {};
  for (const name of PASS_ON) if (typeof headers[name] === "string") out[name] = headers[name];
  const cookie = VISIT_COOKIE.exec(typeof headers.cookie === "string" ? headers.cookie : "")?.[1];
  if (cookie) out.cookie = cookie;
  const host = typeof headers.host === "string" ? headers.host.trim().toLowerCase() : "";
  // The tunnel's own name, as the guest's browser has it: the daemon writes the page's policy for that address.
  if (HOST.test(host)) out["x-forwarded-host"] = host;
  out["x-forwarded-proto"] = "https";
  return out;
}

const gone = (res) => {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" });
  res.end("Not found\n");
};

export function serve({ id, upstream, port = 0, hours = 24, lookEvery = 60_000, onEnd = () => process.exit(0), log = console.log }) {
  const server = http.createServer((req, res) => {
    const pass = allowed(id, req.method ?? "", req.url ?? "");
    const length = Number(req.headers["content-length"] ?? 0);
    const form = req.method !== "POST" || ((req.headers["content-type"] ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded") && length > 0 && length <= FORM_MAX && req.headers["transfer-encoding"] === undefined);
    if (!pass || !form || (req.method !== "POST" && (length > 0 || req.headers["transfer-encoding"] !== undefined))) {
      req.resume();
      return gone(res);
    }
    const on = http.request({ host: upstream.host, port: upstream.port, method: req.method, path: pass.path, headers: headersOn(req.headers) }, (answer) => {
      const headers = { ...answer.headers };
      for (const name of ["connection", "keep-alive", "transfer-encoding", "upgrade"]) delete headers[name];
      res.writeHead(answer.statusCode ?? 502, headers);
      answer.pipe(res);
    });
    on.on("error", () => (res.headersSent ? res.destroy() : gone(res)));
    let taken = 0;
    req.on("data", (chunk) => {
      taken += chunk.length;
      if (taken > FORM_MAX) {
        on.destroy();
        req.destroy();
      } else on.write(chunk);
    });
    req.on("end", () => on.end());
  });
  // A WebSocket, or any other change of protocol, is not a guest link's.
  server.on("upgrade", (_req, socket) => socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  server.on("connect", (_req, socket) => socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"));
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;

  const end = (why) => {
    log(why);
    clearInterval(looking);
    clearTimeout(latest);
    server.close();
    server.closeAllConnections();
    onEnd();
  };
  /** The link still opens: asked of the daemon itself, as a guest would. */
  const look = () => {
    const ask = http.request({ host: upstream.host, port: upstream.port, method: "GET", path: `${PREFIX}${id}`, headers: { "x-forwarded-proto": "https" } }, (answer) => {
      answer.resume();
      if (answer.statusCode === 404) end("The link opens nothing any more: the proxy has stopped. Close the tunnel.");
    });
    ask.on("error", () => end("Nouride does not answer: the proxy has stopped. Close the tunnel."));
    ask.end();
  };
  const looking = setInterval(look, lookEvery);
  const latest = setTimeout(() => end(`${hours} hours are over: the proxy has stopped. Close the tunnel.`), hours * 60 * 60 * 1000);
  return new Promise((ready) => {
    server.listen(port, "127.0.0.1", () => {
      look();
      ready({ server, port: server.address().port, end });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const given = options(process.argv.slice(2));
  const id = idOf(given.link);
  const upstream = upstreamOf(given.to ?? "");
  const hours = Number(given.hours ?? 24);
  if (!id) fail("--link is the guest link, as Share gave it: …/s/artifacts/<id>.");
  if (!upstream) fail("--to is Nouride's own address on this machine: http://127.0.0.1:<its port>.");
  if (!(hours > 0 && hours <= 24 * 14)) fail("--hours is how long this may run at most: up to 336.");
  const { port } = await serve({ id, upstream, port: Number(given.port ?? 0), hours });
  console.log(`listening http://127.0.0.1:${port}`);
  console.log(`the link through a tunnel: https://<the tunnel's name>${PREFIX}${id}`);
}
