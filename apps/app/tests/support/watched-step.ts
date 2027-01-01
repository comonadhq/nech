import * as React from "react";

const watch = (isWatched: boolean) =>
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: isWatched,
    configurable: true,
    writable: true,
  });

export async function act(run: () => unknown): Promise<void> {
  watch(true);
  try {
    await React.act(async () => {
      await run();
    });
  } finally {
    watch(false);
  }
}
