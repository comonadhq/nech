"use client";

import { toast } from "@nech/ui";
import * as React from "react";
import { tabPerson } from "../lib/tab-person";

const NOTICE_MS = 20_000;

export function TabPerson({
  personId,
}: {
  readonly personId: string;
  readonly textKey: string | null;
}): null {
  React.useLayoutEffect(() => {
    if (tabPerson.enter(personId) !== "loaded-again") return;
    toast.info("This tab was open for a different account", {
      description:
        "Nech loaded it again for the account that is signed in now. Text that was not sent is gone.",
      duration: NOTICE_MS,
    });
  }, [personId]);
  return null;
}
