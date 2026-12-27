"use client";

import * as React from "react";
import type { ChatMemory } from "../lib/chat-memory";
import type { TextKeeper } from "../lib/text-keeper";

const LOOK_EVERY_MS = 3_600_000;

export function useKeepTexts({
  memory,
  keeper,
}: {
  readonly memory: ChatMemory;
  readonly keeper: TextKeeper;
}): void {
  React.useEffect(() => {
    const endChanges = memory.subscribe(keeper.change);
    const save = () => void keeper.save();
    const look = () => {
      if (document.visibilityState === "visible") void keeper.look();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") save();
      else look();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", look);
    window.addEventListener("pagehide", save);
    const hourly = setInterval(look, LOOK_EVERY_MS);
    return () => {
      endChanges();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", look);
      window.removeEventListener("pagehide", save);
      clearInterval(hourly);
    };
  }, [memory, keeper]);
}
