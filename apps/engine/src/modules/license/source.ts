/**
 * Where a licensed Community gets its Pro build: from Nouverse, which is asked with the license and answers addresses
 * that open for a quarter of an hour. A `ReleaseSource`, so what is done with the build is what an update does with
 * one: its signature and checksum decide whether it runs, whoever named the address.
 *
 * The same answer says where the license stands, which is how Community knows: it has nothing of its own that could
 * tell. So the page and the change ask through this one place, within what Nouverse allows a license in an hour.
 */

import type { EditionChange } from "@/modules/update/index.ts";
import type { Asking, Brought, LicenseService } from "./client.ts";
import type { LicenseIdentity } from "./files.ts";
import { keptAnswer } from "./kept-answer.ts";

/** An answer is used this long, a failure for less, and a build's never once its addresses are about to close. */
const KEPT_MS = 10 * 60_000;
const FAILURE_KEPT_MS = 30_000;
const CLOSING_MS = 2 * 60_000;

export interface LicenseSource {
  /** Whose license it asks with. */
  deviceSecret: string;
  source: EditionChange["source"];
  /** What the license brings; asked afresh where `force` says so. */
  brought(force?: boolean): Promise<Brought>;
  /** The last answer that came, and when: what is still known while Nouverse cannot be asked. */
  last(): { brought: Brought; at: number } | null;
}

export function createLicenseSource(service: Pick<LicenseService, "build">, identity: LicenseIdentity, asking: () => Promise<Asking>, now: () => number = Date.now): LicenseSource {
  const { deviceId, deviceSecret } = identity;
  // The updater reads an address off it by name, after it has read what is offered.
  let last: { brought: Brought; at: number } | null = null;

  const brought = keptAnswer(
    async () => {
      const answer = await service.build({ deviceId, deviceSecret }, await asking());
      last = { brought: answer, at: now() };
      return answer;
    },
    (answer) => (answer === null ? FAILURE_KEPT_MS : answer.state === "build" ? Math.min(KEPT_MS, answer.build.expiresAt - now() - CLOSING_MS) : KEPT_MS),
    now,
  );

  const address = (tag: string, name: string): string => {
    if (last?.brought.state !== "build" || last.brought.build.tag !== tag) return "";
    const { artifact, checksumFile, url, checksumUrl, signatureUrl } = last.brought.build;
    return new Map([[`${artifact}.tar.gz`, url], [checksumFile, checksumUrl], [`${checksumFile}.sig`, signatureUrl]]).get(name) ?? "";
  };

  return {
    deviceSecret,
    brought,
    last: () => last,
    source: {
      name: "license",
      async releases(options = {}) {
        const answer = await brought(options.force);
        if (answer.state !== "build") return [];
        const { tag, notesUrl, artifact, checksumFile } = answer.build;
        return [{ tag, publishedAt: null, notesUrl, assets: [`${artifact}.tar.gz`, checksumFile] }];
      },
      tarballUrl: (tag, artifact) => address(tag, `${artifact}.tar.gz`),
      checksumUrl: address,
      signatureUrl: (tag, checksums) => address(tag, `${checksums}.sig`),
      staleness: () => null,
      refusal: () => (last ? WHY[last.brought.state] : null),
    },
  };
}

/** Why a license brings no build here, to end a sentence that says none came. */
const WHY: Readonly<Record<Brought["state"], string | null>> = {
  build: null,
  suspended: "its license is suspended",
  ended: "its license has ended",
  unknown: "its license is on another machine now",
  older: "the newest Pro is older than this version",
  update_first: "this version has to be updated first",
  none: "no Pro is made for this machine",
};
