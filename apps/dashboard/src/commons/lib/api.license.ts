/**
 * The license this Nouride has, and taking one: the License page's calls (`routes/license.ts` in the engine), an
 * admin's. Each answers with the whole page as it is afterwards, so what a press did is on the screen at once.
 */

import { control, post, request } from "./api.client";
import type { LicenseStatus } from "@nouride/wire";

/** The daemon asks Nouverse before it answers, more than once for some, and each of those may take its fifteen seconds. */
const PATIENT = { timeoutMs: 60_000 };

export const licenseApi = {
  /** `force` asks Nouverse again rather than show what it said a moment ago: the person pressed for it. */
  licenseStatus: (force = false) => request<LicenseStatus>(`${control}/license${force ? "?force=1" : ""}`, PATIENT),
  enterLicenseCode: (code: string) => post<LicenseStatus>(`${control}/license/code`, { code }, PATIENT),
  connectLicense: () => post<LicenseStatus>(`${control}/license/connect`, {}, PATIENT),
  stopConnectingLicense: () => request<LicenseStatus>(`${control}/license/connect`, { method: "DELETE", ...PATIENT }),
  changeToPro: () => post<LicenseStatus>(`${control}/license/upgrade`, {}, PATIENT),
};
