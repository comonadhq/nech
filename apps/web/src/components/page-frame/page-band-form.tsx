"use client";

import { NECH_WEBSITE_URL } from "@nech/contracts";
import { onFirstUse } from "../docs/first-use";

function JoinLink() {
  return <a href={`${NECH_WEBSITE_URL}/#join`}>Join the waiting list</a>;
}

export const PageBandForm = onFirstUse(
  async () => (await import("./band-form")).BandForm,
  JoinLink,
);
