/**
 * Nouride's own page (`nouride-page.ts`), where a person lands outside the dashboard: a guest link's password, a guest
 * link that is not there, and any address that is no page. They were bare pages in the browser's own serif, and a
 * page with no style at all for a link that is not there (its style was cut, for want of a nonce): the cat for the
 * state, a card, and "Powered by Nouride", from a stylesheet and pictures the build copies, under policies that take
 * them, with no script and no inline style.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GONE_PAGE, passwordPage, shellPolicy } from "@/modules/web/artifact-guest-page.ts";
import { parseConfig } from "@/modules/config/global/index.ts";
import { bindWebServer, SECURITY_HEADERS, type WebServer } from "@/modules/web/server.ts";

const ROOT = join(import.meta.dir, "../../../..");
const directive = (policy: string, name: string) => policy.split("; ").find((one) => one.startsWith(`${name} `))?.slice(name.length + 1) ?? "";
/** What a page asks for from this address, by kind. */
const asks = (html: string) => ({
  styles: [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]),
  pictures: [...html.matchAll(/<img [^>]*src="([^"]+)"/g)].map((m) => m[1]),
});

describe("the pages a guest lands on", () => {
  test("the password: the shield cat over a card with the form, and Powered by Nouride; no script, no inline style", () => {
    const html = passwordPage({ action: "/s/artifacts/abc", wrong: true });
    expect(asks(html)).toEqual({ styles: ["/dashboard/brand/page.css"], pictures: ["/dashboard/brand/security.webp", "/dashboard/favicon.png"] });
    expect(html).toContain('<main class="card"><h1>This page has a password</h1>');
    expect(html).toContain('<p class="wrong" role="alert">That password is not right.</p>');
    expect(html).toContain('<form method="post" action="/s/artifacts/abc">');
    expect(html).toContain('Powered by <a href="https://nouride.com" rel="noopener">Nouride</a>');
    expect(html).not.toMatch(/<script|<style|style="/);
  });

  test("a link that is not there: the lost cat, the same card and line", () => {
    expect(asks(GONE_PAGE).pictures[0]).toBe("/dashboard/brand/lost.webp");
    expect(asks(GONE_PAGE).styles).toEqual(["/dashboard/brand/page.css"]);
    expect(GONE_PAGE).toContain("<h1>This link is not there</h1>");
    expect(GONE_PAGE).toContain("Powered by");
  });

  test("a guest page's policy takes the stylesheet, the pictures and the faces from this address, and still no script", () => {
    const policy = shellPolicy("ab12", [], true);
    expect(directive(policy, "style-src")).toBe("'nonce-ab12' 'self'");
    expect(directive(policy, "img-src")).toBe("'self' data:");
    expect(directive(policy, "font-src")).toBe("'self'");
    expect(directive(policy, "script-src")).toBe("'none'");
  });

  test("the stylesheet is in the dashboard's build, and the build copies each picture and face it names", () => {
    const css = readFileSync(join(ROOT, "apps/dashboard/public/brand/page.css"), "utf8");
    const named = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!);
    const sync = readFileSync(join(ROOT, "scripts/sync-brand.ts"), "utf8");
    for (const file of [...named, "lost.webp", "security.webp"]) expect(sync, file).toContain(`to: "apps/dashboard/public/brand/${file}"`);
    for (const [, from] of sync.matchAll(/from: "([^"]+)", to: "apps\/dashboard\/public\/brand\//g)) expect(existsSync(join(ROOT, from!)), from).toBe(true);
  });
});

describe("an address that is no page, on the daemon's own server", () => {
  let web: WebServer | undefined;
  afterEach(async () => {
    await web?.server.stop(true);
    web = undefined;
  });

  test("a browser is shown Nouride's page, under the dashboard's policy, which takes it; a program gets a word", async () => {
    const config = parseConfig({});
    config.dashboard.host = "127.0.0.1";
    config.dashboard.port = 0;
    web = bindWebServer(config, Date.now(), { phase: "ready" });
    web.serve({ config, db: { walSizeBytes: () => 0 }, gateways: new Map(), startedAt: Date.now(), configSource: null, status: "ready", agentCount: 0, providerErrors: new Map(), backgroundTimers: [] } as never, {});
    const origin = `http://127.0.0.1:${web.server.port}`;
    const page = await fetch(`${origin}/no/such/page`, { headers: { accept: "text/html,application/xhtml+xml" } });
    const html = await page.text();
    expect(page.status).toBe(404);
    expect(page.headers.get("content-type")).toStartWith("text/html");
    expect(html).toContain("<h1>No page here</h1>");
    expect(html).toContain('<a class="go" href="/dashboard/">Go to the dashboard</a>');
    expect(asks(html).pictures[0]).toBe("/dashboard/brand/lost.webp");
    const policy = page.headers.get("content-security-policy")!;
    expect(policy).toBe(SECURITY_HEADERS["Content-Security-Policy"]!);
    expect(directive(policy, "style-src").split(" ")).toContain("'self'");
    expect(directive(policy, "img-src").split(" ")).toContain("'self'");
    const program = await fetch(`${origin}/no/such/page`);
    expect(program.status).toBe(404);
    expect(await program.text()).toBe("Not found");
  });
});
