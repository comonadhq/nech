import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@nech/ui";
import { BrandLockup } from "../../../components/brand-mark";
import { ConnectRedeemClient } from "../../../components/connect-redeem-client";
import { readConnectManifestForPage } from "../../../lib/api-client";
import { clientKeyOf, CONNECT_TOKEN_HEADER } from "../../../lib/connect-route";
import { parseConnectPageManifest } from "../../../lib/contacts-model";
import { getCanonicalWebOrigin } from "../../../lib/origin";
import { readApiError } from "../../../lib/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.connect,
  robots: { index: false, follow: false },
};

export default async function ConnectPage() {
  const requestHeaders = await headers();
  const token = requestHeaders.get(CONNECT_TOKEN_HEADER);
  if (!token) notFound();
  const result = await readConnectManifestForPage(
    token,
    clientKeyOf(requestHeaders),
  );
  if (result.status === 404) notFound();
  const manifest =
    result.status === 200
      ? parseConnectPageManifest(result.body, getCanonicalWebOrigin())
      : undefined;
  if (!manifest)
    return (
      <main className="mx-auto max-w-lg space-y-6 px-5 py-12">
        <BrandLockup />
        <Alert tone="danger">
          <AlertTitle>Cannot open this invitation</AlertTitle>
          <AlertDescription>
            {readApiError(
              result.body,
              "The invitation service is unavailable.",
            )}
            {result.status === 429 && result.retryAfter
              ? " Try again in " + result.retryAfter + " seconds."
              : ""}
          </AlertDescription>
        </Alert>
      </main>
    );
  return <ConnectRedeemClient manifest={manifest} />;
}
