import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import type * as React from "react";
import { CompanyLegalFooter } from "../../../components/company-legal-footer";
import { LostLink } from "../../../components/connect/lost-link";
import { findGuestChatHere } from "../../../lib/find-guest-chat-here";

export const metadata: Metadata = {
  ...PORTAL_PREVIEWS.connect,
  robots: { index: false, follow: false },
};

export default async function ConnectNotFound(): Promise<React.JSX.Element> {
  return (
    <>
      <LostLink chatHere={findGuestChatHere(await cookies())} />
      <CompanyLegalFooter />
    </>
  );
}
