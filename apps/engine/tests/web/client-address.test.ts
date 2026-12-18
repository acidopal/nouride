/**
 * Who a request is counted against (`web/client-address.ts`): the socket's peer, or behind a proxy named in
 * `[dashboard] trusted_proxies` the address that proxy wrote at the right end of `X-Forwarded-For`. Behind a proxy not
 * named, every request shared the proxy's address: a stranger's thirty wrong passwords made the owner wait.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { clientAddress, trustedSet } from "@/modules/web/client-address.ts";
import { bindWebServer, type WebServer } from "@/modules/web/server.ts";
import { parseConfig } from "@/modules/config/global/index.ts";
import { validate } from "@/modules/config/global/validate.ts";

const proxy = trustedSet(["192.168.0.111", "192.168.0.112"]);

describe("clientAddress", () => {
  test("from a trusted proxy, the address it wrote last", () => {
    expect(clientAddress("192.168.0.111", "203.0.113.5", proxy)).toBe("203.0.113.5");
  });

  test("what the client wrote itself is never read: only the right end, past the trusted proxies", () => {
    // The client sent "127.0.0.1"; the proxy appended the address it really came from.
    expect(clientAddress("192.168.0.111", "127.0.0.1, 203.0.113.5", proxy)).toBe("203.0.113.5");
    // Two trusted proxies in a row: the first address past them.
    expect(clientAddress("192.168.0.111", "198.51.100.9, 203.0.113.5, 192.168.0.112", proxy)).toBe("203.0.113.5");
  });

  test("a peer that is not a trusted proxy is the client, whatever its header says", () => {
    expect(clientAddress("203.0.113.5", "198.51.100.1", proxy)).toBe("203.0.113.5");
    expect(clientAddress("192.168.0.111", "198.51.100.1", trustedSet([]))).toBe("192.168.0.111");
  });

  test("a trusted proxy with no header, or one that is not addresses, is the proxy itself", () => {
    expect(clientAddress("192.168.0.111", null, proxy)).toBe("192.168.0.111");
    expect(clientAddress("192.168.0.111", "", proxy)).toBe("192.168.0.111");
    expect(clientAddress("192.168.0.111", "203.0.113.5, not-an-address", proxy)).toBe("192.168.0.111");
  });

  test("a dual-stack socket's form of an IPv4 address matches the proxy written plainly", () => {
    expect(clientAddress("::ffff:192.168.0.111", "203.0.113.5", proxy)).toBe("203.0.113.5");
    expect(clientAddress("192.168.0.111", "::ffff:203.0.113.5", proxy)).toBe("203.0.113.5");
  });

  test("no peer is no address", () => {
    expect(clientAddress(null, "203.0.113.5", proxy)).toBeNull();
  });
});

describe("the server", () => {
  let web: WebServer | undefined;
  afterEach(async () => {
    await web?.server.stop(true);
    web = undefined;
  });

  async function seen(trusted: string[], forwardedFor: string): Promise<{ client: string | null; peer: string | null }> {
    const config = parseConfig({ dashboard: { trusted_proxies: trusted } });
    config.dashboard.host = "127.0.0.1";
    config.dashboard.port = 0;
    web = bindWebServer(config, Date.now(), { phase: "ready" });
    web.serve(
      { config, db: { walSizeBytes: () => 0 }, gateways: new Map(), startedAt: Date.now(), configSource: null, status: "ready", agentCount: 0, providerErrors: new Map(), backgroundTimers: [] } as never,
      {
        mountControl: (app) =>
          app.get("/api/control/who", (c) => {
            const env = c.env as { clientAddress: string | null; peerAddress: string | null };
            return c.json({ client: env.clientAddress, peer: env.peerAddress });
          }),
      },
    );
    return (await (await fetch(`http://127.0.0.1:${web.server.port}/api/control/who`, { headers: { "x-forwarded-for": forwardedFor } })).json()) as { client: string | null; peer: string | null };
  }

  test("a request through a trusted proxy is the address the proxy names; the socket stays the peer", async () => {
    expect(await seen(["127.0.0.1"], "203.0.113.5")).toEqual({ client: "203.0.113.5", peer: "127.0.0.1" });
  });

  test("with no proxy trusted the header is not read", async () => {
    expect(await seen([], "203.0.113.5")).toEqual({ client: "127.0.0.1", peer: "127.0.0.1" });
  });
});

describe("[dashboard] trusted_proxies", () => {
  test("holds addresses: a name or a range is refused at load, naming the field", () => {
    const loaded = (proxies: string[]) => {
      const config = parseConfig({ dashboard: { trusted_proxies: proxies } });
      validate(config);
      return config.dashboard.trustedProxies;
    };
    expect(loaded(["192.168.0.111", "fd00::1"])).toEqual(["192.168.0.111", "fd00::1"]);
    expect(() => loaded(["proxy.lan"])).toThrow(/trusted_proxies/);
    expect(() => loaded(["10.0.0.0/8"])).toThrow(/trusted_proxies/);
  });
});
