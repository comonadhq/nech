"use client";

import { onFirstUse } from "../docs/first-use";

function JoinLink() {
  return <a href="/#join">Join the waiting list</a>;
}

export const PageBandForm = onFirstUse(
  async () => (await import("./band-form")).BandForm,
  JoinLink,
);
