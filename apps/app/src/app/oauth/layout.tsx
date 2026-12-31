import type * as React from "react";
import { CompanyLegalFooter } from "../../components/company-legal-footer";
import { SignedInPerson } from "../../components/signed-in-person";

export default function OAuthLayout({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      <SignedInPerson />
      {children}
      <CompanyLegalFooter />
    </>
  );
}
