/**
 * What Nouride asks Nouverse about a license: whether Pro is on sale and made for this machine, a license taken by its
 * code or through its owner's account, and the Pro build a license brings.
 *
 * Asked when an admin opens the License page or takes a license, and never on its own. A refusal is told apart from an
 * answer that never came, since a person does something else about each. Nothing answered is trusted for what it leads
 * to: an address a person would press is a web address or nothing, and the build is held to the key this program
 * carries before any of it runs (`packages/update`).
 */

import type { LicenseBuild, LicenseHeld, LicenseProduct } from "@nouride/wire";

/** Nouverse's service. `NOURIDE_LICENSE_SERVICE_URL` names another one, for a test against a copy of it. */
const LICENSE_SERVICE_URL = "https://service.nouverse.tech";
/** Someone is waiting on a page. */
const TIMEOUT_MS = 15_000;

/** The machine a license is asked for. The secret is made here, kept here, and what the license answers to from then on. */
export interface Machine {
  secret: string;
  name: string;
  version: string;
  target: string;
}

/** What a build is asked for: what runs here, on what, and which releases it follows. */
export type Asking = { version: string; target: string; track: "latest" | "lts" };

export interface Offered {
  product: LicenseProduct | null;
  build: LicenseBuild;
  targets: string[];
  libraryUrl: string | null;
}

/** A license put on this machine: what to keep of it, less the secret, which never travels back. */
export interface Taken {
  identity: { deviceId: string; endpoint: string; appUrl: string; edition: string };
  owner: { email: string; name: string } | null;
}

/** A connection to an account that has begun: the code only this machine holds, and the one its person looks for. */
export interface Connecting {
  deviceCode: string;
  userCode: string;
  url: string;
  expiresAt: number;
  pollMs: number;
}

export type Polled = { state: "pending" | "denied" | "expired" } | { state: "approved"; taken: Taken };

/** A Pro build, at addresses that open until `expiresAt`. */
export interface Build {
  tag: string;
  notesUrl: string | null;
  artifact: string;
  checksumFile: string;
  url: string;
  checksumUrl: string;
  signatureUrl: string;
  expiresAt: number;
}

/** What a license brings. `unknown`: its secret is not this license's any more, which is what moving one does. */
export type Brought =
  | { state: "build"; build: Build }
  | { state: Exclude<LicenseBuild, "available"> | "suspended" | "unknown" }
  | { state: "ended"; ended: NonNullable<LicenseHeld["ended"]> };

export type Refusal = "not_found" | "on_machine" | "licensed" | "expired" | "suspended" | "retired" | "invalid" | "limited";

/** Nouverse's no, and to what. */
export class LicenseRefused extends Error {
  override name = "LicenseRefused";
  constructor(
    readonly refusal: Refusal,
    message: string,
  ) {
    super(message);
  }
}

/** Nouverse could not be asked: no way there, no answer in time, or one that is none. */
export class LicenseUnreachable extends Error {
  override name = "LicenseUnreachable";
}

export interface LicenseService {
  offer(asking: Asking): Promise<Offered>;
  take(code: string, machine: Machine): Promise<Taken>;
  connect(machine: Machine): Promise<Connecting>;
  poll(deviceCode: string): Promise<Polled>;
  build(license: { deviceId: string; deviceSecret: string }, asking: Asking): Promise<Brought>;
}

type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const raw = (value: unknown): Raw => (isRaw(value) ? value : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A web address, or null. `secure`: over HTTPS alone, as one a secret or a build travels over. */
function webAddress(value: unknown, secure = false): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const { protocol } = new URL(value);
  return protocol === "https:" || (protocol === "http:" && !secure) ? value : null;
}

const BUILDS: readonly LicenseBuild[] = ["available", "older", "update_first", "none"];
const REFUSALS: Readonly<Record<string, Refusal>> = {
  NOT_FOUND: "not_found",
  ON_MACHINE: "on_machine",
  LICENSED: "licensed",
  EXPIRED: "expired",
  SUSPENDED: "suspended",
  RETIRED: "retired",
};

/** Why a license ended, as Nouverse says it. A reason this build does not know is an end all the same. */
function readEnded(said: unknown): NonNullable<LicenseHeld["ended"]> {
  const { reason, at } = raw(said);
  return {
    reason: reason === "refunded" || reason === "revoked" ? reason : "retired",
    at: typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : null,
  };
}

function readTaken(said: unknown, secure: boolean): Taken {
  const identity = raw(raw(said).identity);
  const owner = raw(raw(said).owner);
  const endpoint = webAddress(identity.endpoint, secure);
  const appUrl = webAddress(identity.appUrl, secure);
  if (!text(identity.deviceId) || !endpoint || !appUrl) throw new LicenseUnreachable("Nouverse gave a license this Nouride cannot read");
  return {
    identity: { deviceId: text(identity.deviceId), endpoint, appUrl, edition: text(identity.edition) || "pro" },
    owner: text(owner.email) ? { email: text(owner.email), name: text(owner.name) } : null,
  };
}

function readBuild(said: Raw, secure: boolean): Build {
  const [url, checksumUrl, signatureUrl] = [said.url, said.checksumUrl, said.signatureUrl].map((address) => webAddress(address, secure));
  const expiresAt = Date.parse(text(said.expiresAt));
  if (!text(said.tag) || !text(said.artifact) || !text(said.checksumFile) || !url || !checksumUrl || !signatureUrl || Number.isNaN(expiresAt)) {
    throw new LicenseUnreachable("Nouverse named a build this Nouride cannot read");
  }
  return { tag: text(said.tag), notesUrl: webAddress(said.notesUrl), artifact: text(said.artifact), checksumFile: text(said.checksumFile), url, checksumUrl, signatureUrl, expiresAt };
}

/** Where the service is: Nouverse's, or the one the environment names. */
export function licenseServiceUrl(env: Record<string, string | undefined>): string {
  return (env.NOURIDE_LICENSE_SERVICE_URL?.trim() || LICENSE_SERVICE_URL).replace(/\/+$/, "");
}

export function createLicenseService(base: string, fetchImpl: typeof fetch = fetch): LicenseService {
  /** A copy asked without HTTPS, on the machine that tests against it, may name addresses like its own. */
  const secure = !base.startsWith("http:");

  /** An answer in its envelope, whatever its status says. */
  async function ask(path: string, body?: object): Promise<{ status: number; said: Raw }> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/api/licenses/nouride${path}`, {
        method: body ? "POST" : "GET",
        headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        // What is sent holds a license's code or its secret: it goes to this address, and to no other one named back.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new LicenseUnreachable(`could not reach ${base}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // First: a limiter in front of the service need not answer in its envelope.
    if (response.status === 429) throw new LicenseRefused("limited", "too many tries from this address");
    const said: unknown = await response.json().catch(() => null);
    if (!isRaw(said) || response.status >= 500) throw new LicenseUnreachable(`${base} answered ${response.status}${isRaw(said) && text(said.message) ? ` (${text(said.message)})` : ""}`);
    return { status: response.status, said };
  }

  /** What was asked for, where anything but it is a refusal. */
  async function given(path: string, body?: object): Promise<Raw> {
    const { said } = await ask(path, body);
    if (said.success === true && isRaw(said.payload)) return said.payload;
    throw new LicenseRefused(REFUSALS[text(raw(said.error).license)] ?? "invalid", text(said.message) || "no reason given");
  }

  return {
    async offer(asking) {
      const said = await given(`/offer?${new URLSearchParams(asking)}`);
      const product = raw(said.product);
      const url = webAddress(product.url);
      const state = raw(said.build).state;
      return {
        product: url && text(product.name) ? { name: text(product.name), url } : null,
        build: BUILDS.find((known) => known === state) ?? "none",
        targets: Array.isArray(said.targets) ? said.targets.filter((target) => typeof target === "string") : [],
        libraryUrl: webAddress(said.libraryUrl),
      };
    },
    async take(code, machine) {
      return readTaken(await given("/take", { code, machine }), secure);
    },
    async connect(machine) {
      const said = await given("/connect", { machine });
      const url = webAddress(said.url);
      const expiresAt = Date.parse(text(said.expiresAt));
      if (!text(said.deviceCode) || !text(said.userCode) || !url || Number.isNaN(expiresAt)) throw new LicenseUnreachable("Nouverse gave a code this Nouride cannot read");
      return { deviceCode: text(said.deviceCode), userCode: text(said.userCode), url, expiresAt, pollMs: Math.max(1, Number(said.interval) || 5) * 1000 };
    },
    async poll(deviceCode) {
      const said = await given("/connect/poll", { deviceCode });
      if (said.state === "approved") return { state: "approved", taken: readTaken(said.taken, secure) };
      return { state: said.state === "denied" || said.state === "expired" ? said.state : "pending" };
    },
    async build(license, asking) {
      const { status, said } = await ask("/build", { ...license, ...asking });
      if (status === 401) return { state: "unknown" };
      const payload = raw(said.payload);
      if (status === 410 || payload.reason === "retired") return { state: "ended", ended: readEnded(payload.retired) };
      if (isRaw(payload.build)) return { state: "build", build: readBuild(payload.build, secure) };
      if (payload.reason === "suspended" || payload.reason === "older" || payload.reason === "update_first") return { state: payload.reason };
      if (said.success === true) return { state: "none" };
      throw new LicenseRefused("invalid", text(said.message) || `answered ${status}`);
    },
  };
}
