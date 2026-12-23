/**
 * What Nouride asks Nouverse about a license, and what it makes of the answers (`modules/license/client.ts`), read off
 * answers Nouverse gave (`nouverse.ts`): a no is told apart from no answer, and nothing it names is trusted for itself.
 */

import { describe, expect, test } from "bun:test";
import { createLicenseService, LicenseRefused, LicenseUnreachable, licenseServiceUrl, type Refusal } from "@/modules/license/index.ts";
import { ANSWERS, BUILD, ID, nouverse, SECRET } from "./nouverse.ts";

const BASE = "https://service.nouverse.tech";
const MACHINE = { secret: SECRET, name: "home-server", version: "0.8.72", target: "linux-x64" };
const ASKING = { version: "0.8.72", target: "linux-x64", track: "latest" as const };

/** What a call that must fail failed with. */
async function failure(call: Promise<unknown>): Promise<Error> {
  return call.then(
    () => expect.unreachable("it was answered"),
    (err: Error) => err,
  ) as Promise<Error>;
}

describe("what Pro there is for this machine", () => {
  test("asked by what runs here, with nothing of the machine but that", async () => {
    const { asked, fetchImpl } = nouverse({ "/offer": ANSWERS.offer });
    const offer = await createLicenseService(BASE, fetchImpl).offer(ASKING);
    expect(offer).toEqual({ product: { name: "Nouride Pro", url: "https://app.nouverse.tech/vault/products/nouride-pro" }, build: "none", targets: [], libraryUrl: "https://app.nouverse.tech/vault/library" });
    expect(asked.map(({ method, url, body }) => ({ method, url, body }))).toEqual([{ method: "GET", url: `${BASE}/api/licenses/nouride/offer?version=0.8.72&target=linux-x64&track=latest`, body: null }]);
  });

  test("not on sale is no product, and an address that is no web address is none to press", async () => {
    const offered = (payload: object) => createLicenseService(BASE, nouverse({ "/offer": { status: 200, body: { ...ANSWERS.offer.body, payload: { ...ANSWERS.offer.body.payload, ...payload } } } }).fetchImpl).offer(ASKING);
    expect((await offered({ product: null })).product).toBeNull();
    expect(await offered({ product: { name: "Nouride Pro", url: "javascript:alert(1)" }, libraryUrl: "file:///etc/passwd" })).toMatchObject({ product: null, libraryUrl: null });
    expect(await offered({ build: { state: "available", tag: "v0.8.99" }, targets: ["linux-x64", 7, "darwin-arm64"] })).toMatchObject({ build: "available", targets: ["linux-x64", "darwin-arm64"] });
    // A state from a later Nouverse: nothing is offered on a guess.
    expect((await offered({ build: { state: "soon" } })).build).toBe("none");
  });
});

describe("a license taken by its code", () => {
  test("sends the code and the machine, and answers who the license is and whose", async () => {
    const { asked, fetchImpl } = nouverse({ "/take": ANSWERS.taken });
    const taken = await createLicenseService(BASE, fetchImpl).take("the-code", MACHINE);
    expect(taken).toEqual({ identity: { deviceId: ID, endpoint: BASE, appUrl: "https://app.nouverse.tech", edition: "pro" }, owner: { email: "ana@example.com", name: "Ana" } });
    expect(asked[0]).toMatchObject({ method: "POST", url: `${BASE}/api/licenses/nouride/take`, body: { code: "the-code", machine: MACHINE } });
    // The secret goes to this address and to no other one it is sent on to, and nobody waits on it for ever.
    expect(asked[0]!.init.redirect).toBe("error");
    expect(asked[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  test("each of Nouverse's reasons is its own, for a person to do something about", async () => {
    const no = (license: string) => ({ status: 409, body: { success: false, message: "no", payload: null, error: { license } } });
    const cases: [object & { status: number; body: object | string }, Refusal][] = [
      [ANSWERS.unknownCode, "not_found"],
      [ANSWERS.onMachine, "on_machine"],
      [no("LICENSED"), "licensed"],
      [no("EXPIRED"), "expired"],
      [no("SUSPENDED"), "suspended"],
      [no("RETIRED"), "retired"],
      [no("SOMETHING_NEW"), "invalid"],
      [ANSWERS.offerRefused, "invalid"],
      // A limiter in front of the service answers in no envelope of its.
      [{ status: 429, body: "<html>Too Many Requests</html>" }, "limited"],
    ];
    for (const [answer, refusal] of cases) {
      const err = await failure(createLicenseService(BASE, nouverse({ "/take": answer }).fetchImpl).take("c", MACHINE));
      expect(err).toBeInstanceOf(LicenseRefused);
      expect((err as LicenseRefused).refusal).toBe(refusal);
    }
  });

  test("no answer, or one that is none, is Nouverse out of reach and never a no", async () => {
    const down = async () => Promise.reject(new Error("getaddrinfo ENOTFOUND"));
    const cases = [down, { status: 503, body: ANSWERS.unknownCode.body }, { status: 502, body: "<html>Bad Gateway</html>" }, { status: 200, body: "<html>Sign in to this Wi-Fi</html>" }];
    for (const answer of cases) {
      expect(await failure(createLicenseService(BASE, nouverse({ "/take": answer }).fetchImpl).take("c", MACHINE))).toBeInstanceOf(LicenseUnreachable);
    }
  });

  test("an identity that cannot be read, or that would sync without HTTPS, is not taken", async () => {
    const given = (identity: object) => ({ status: 200, body: { ...ANSWERS.taken.body, payload: { ...ANSWERS.taken.body.payload, identity: { ...ANSWERS.taken.body.payload.identity, ...identity } } } });
    for (const identity of [{ endpoint: "http://service.nouverse.tech" }, { endpoint: "" }, { appUrl: "ftp://x" }, { deviceId: 7 }]) {
      expect(await failure(createLicenseService(BASE, nouverse({ "/take": given(identity) }).fetchImpl).take("c", MACHINE))).toBeInstanceOf(LicenseUnreachable);
    }
    // A copy tested on this machine, asked without HTTPS, may name itself.
    const local = await createLicenseService("http://127.0.0.1:4000", nouverse({ "/take": given({ endpoint: "http://127.0.0.1:4000" }) }).fetchImpl).take("c", MACHINE);
    expect(local.identity.endpoint).toBe("http://127.0.0.1:4000");
  });
});

describe("a license taken through an account", () => {
  test("a code for the person, one for this machine, and how often to ask", async () => {
    const { asked, fetchImpl } = nouverse({ "/connect": ANSWERS.connect });
    expect(await createLicenseService(BASE, fetchImpl).connect(MACHINE)).toEqual({
      deviceCode: "W3-3EguLgVeEL8MBOdckGigJOtYUYBD2QAeUFPQqXxc",
      userCode: "Y0FT-J72N",
      url: "https://app.nouverse.tech/connect",
      expiresAt: Date.parse("2026-12-23T05:30:22.498Z"),
      pollMs: 5000,
    });
    expect(asked[0]!.body).toEqual({ machine: MACHINE });
  });

  test("asked about: waiting, turned away, over, or approved with the license", async () => {
    const poll = (answer: { status: number; body: object }) => createLicenseService(BASE, nouverse({ "/connect/poll": answer }).fetchImpl).poll("d");
    expect(await poll(ANSWERS.pending)).toEqual({ state: "pending" });
    expect(await poll(ANSWERS.denied)).toEqual({ state: "denied" });
    expect(await poll(ANSWERS.expired)).toEqual({ state: "expired" });
    expect(await poll(ANSWERS.approved)).toMatchObject({ state: "approved", taken: { identity: { deviceId: ID }, owner: { email: "ana@example.com" } } });
  });
});

describe("what a license brings", () => {
  const brings = (answer: { status: number; body: object }) => {
    const { asked, fetchImpl } = nouverse({ "/build": answer });
    return { asked, brought: createLicenseService(BASE, fetchImpl).build({ deviceId: ID, deviceSecret: SECRET }, ASKING) };
  };
  const without = (reason: string) => ({ status: 200, body: { ...ANSWERS.noBuild.body, payload: { build: null, reason } } });

  test("a build, at addresses that open for a while", async () => {
    const { asked, brought } = brings(ANSWERS.build);
    expect(await brought).toEqual({
      state: "build",
      build: { tag: "v0.8.99", notesUrl: BUILD.notesUrl, artifact: BUILD.artifact, checksumFile: "CHECKSUMS-pro", url: BUILD.url, checksumUrl: BUILD.checksumUrl, signatureUrl: BUILD.signatureUrl, expiresAt: Date.parse(BUILD.expiresAt) },
    });
    expect(asked[0]!.body).toEqual({ deviceId: ID, deviceSecret: SECRET, ...ASKING });
  });

  test("none, and why: each is told apart", async () => {
    expect(await brings(ANSWERS.noBuild).brought).toEqual({ state: "none" });
    for (const reason of ["older", "update_first", "suspended"] as const) expect(await brings(without(reason)).brought).toEqual({ state: reason });
    // Moved: the secret is not that license's any more.
    expect(await brings(ANSWERS.movedAway).brought).toEqual({ state: "unknown" });
    expect(await brings(ANSWERS.ended).brought).toEqual({ state: "ended", ended: { reason: "refunded", at: "2026-12-23T03:42:41.960Z" } });
  });

  test("an end whose reason a later Nouverse words anew is an end all the same", async () => {
    const answer = { status: 410, body: { ...ANSWERS.ended.body, payload: { build: null, reason: "retired", retired: { reason: "expired", at: "soon" } } } };
    expect(await brings(answer).brought).toEqual({ state: "ended", ended: { reason: "retired", at: null } });
  });

  test("a build that cannot be read, or would come without HTTPS, is no answer", async () => {
    for (const wrong of [{ url: "http://builds.example/x" }, { signatureUrl: null }, { expiresAt: "soon" }, { tag: "" }]) {
      const answer = { status: 200, body: { ...ANSWERS.build.body, payload: { build: { ...BUILD, ...wrong } } } };
      expect(await failure(brings(answer).brought)).toBeInstanceOf(LicenseUnreachable);
    }
  });
});

test("Nouverse is asked, or the one the environment names for a test against a copy of it", () => {
  expect(licenseServiceUrl({})).toBe(BASE);
  expect(licenseServiceUrl({ NOURIDE_LICENSE_SERVICE_URL: "  " })).toBe(BASE);
  expect(licenseServiceUrl({ NOURIDE_LICENSE_SERVICE_URL: "http://127.0.0.1:4000/" })).toBe("http://127.0.0.1:4000");
});
