import { ExternalLink } from "lucide-react";
import type { LicenseStatus } from "@nouride/wire";

/** Where a Pro without a license gets one: nothing to say while Nouverse is away, as whether there is one is its word. */
export function GetLicense({ status }: { status: Pick<LicenseStatus, "product" | "unreachable"> }) {
  if (status.unreachable) return null;
  if (!status.product) return <p className="text-sm text-base-content/65">Licenses are not on sale just now.</p>;
  return (
    <a href={status.product.url} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm gap-2">
      Get a license <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}
