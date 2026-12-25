import type * as React from "react";
import { ForbiddenView } from "../components/forbidden-view";
import { SignedInPerson } from "../components/signed-in-person";

export default function ForbiddenPage(): React.JSX.Element {
  return (
    <>
      <SignedInPerson />
      <ForbiddenView />
    </>
  );
}
