import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import type * as React from "react";
import { BrandLockup } from "../../components/brand-mark";
import { UploadAddressPage } from "../../components/upload/upload-address-view";
import { resolvePublicApiUrl } from "../../lib/env";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.upload,
  robots: { index: false, follow: false },
};

export default function UploadPage(): React.JSX.Element {
  const api = resolvePublicApiUrl();
  if (!api.ok) throw new Error(api.reason);
  return (
    <>
      <header className="border-b border-edge bg-surface">
        <div className="mx-auto max-w-xl px-4 py-3 sm:px-6">
          <BrandLockup />
        </div>
      </header>
      <UploadAddressPage apiOrigin={api.origin} />
    </>
  );
}
