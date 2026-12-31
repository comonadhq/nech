import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@nech/ui";
import { BrandLockup } from "../../../components/brand-mark";
import { CompanyLegalFooter } from "../../../components/company-legal-footer";
import { ConnectRedeemClient } from "../../../components/connect-redeem-client";
import { ReloadButton } from "../../../components/reload-button";
import { readConnectManifestForPage } from "../../../lib/api-client";
import { CONNECT_TOKEN_HEADER } from "../../../lib/connect-route";
import { parseConnectPageManifest } from "../../../lib/contacts-model";
import { findGuestChatHere } from "../../../lib/find-guest-chat-here";
import { getCanonicalWebOrigin } from "../../../lib/origin";
import { describeConnectLimit, readApiError } from "../../../lib/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.connect,
  robots: { index: false, follow: false },
};

export default async function ConnectPage() {
  const requestHeaders = await headers();
  const token = requestHeaders.get(CONNECT_TOKEN_HEADER);
  if (!token) notFound();
  const result = await readConnectManifestForPage(token, {
    headers: requestHeaders,
  });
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
            {result.status === 429
              ? describeConnectLimit(result.retryAfter)
              : readApiError(
                  result.body,
                  "The invitation service is unavailable.",
                )}
          </AlertDescription>
        </Alert>
        <ReloadButton>Try again</ReloadButton>
        <CompanyLegalFooter />
      </main>
    );
  return (
    <>
      <ConnectRedeemClient
        manifest={manifest}
        chatHere={findGuestChatHere(await cookies())}
      />
      <CompanyLegalFooter />
    </>
  );
}
