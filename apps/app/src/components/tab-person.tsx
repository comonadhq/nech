"use client";

import { toast } from "@nech/ui";
import * as React from "react";
import { tabPerson } from "../lib/tab-person";
import { useChatMemory, useTextKeeper } from "./chat-memory-provider";

const NOTICE_MS = 20_000;

export function TabPerson({
  personId,
  workspaceIds,
  textKey,
}: {
  readonly personId: string;
  readonly workspaceIds: readonly string[] | null;
  readonly textKey: string | null;
}): null {
  const memory = useChatMemory();
  const keeper = useTextKeeper();
  React.useLayoutEffect(() => {
    const entered = tabPerson.enter(personId);
    if (entered === "leaves") return;
    memory.setWorkspaces(workspaceIds);
    if (textKey !== null) keeper.start(personId, textKey);
    if (entered !== "loaded-again") return;
    toast.info("This tab was open for a different account", {
      description:
        "Nech loaded it again for the account that is signed in now. Text that was not sent is gone.",
      duration: NOTICE_MS,
    });
  }, [personId, textKey, keeper, memory, workspaceIds]);
  return null;
}
