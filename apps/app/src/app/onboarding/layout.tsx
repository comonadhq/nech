import type * as React from "react";
import { SignedInPerson } from "../../components/signed-in-person";

export default function OnboardingLayout({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      <SignedInPerson />
      {children}
    </>
  );
}
