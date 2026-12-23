/**
 * The license of this Nouride: taken from Nouverse, kept beside the data, and on Community, the way to the Pro build it
 * brings. What a licensed Pro does with it (its syncs, its updates) is the Pro plugin's, which reads the same files.
 */

export { createLicenseService, LicenseRefused, LicenseUnreachable, licenseServiceUrl, type Refusal } from "./client.ts";
export { identityOn, putLicenseAside, takeLicenseBack } from "./files.ts";
export { hostedFor } from "./install-kind.ts";
export { LicenseNotNow, Licenses, type LicensedPlugin, type NotNow } from "./service.ts";
