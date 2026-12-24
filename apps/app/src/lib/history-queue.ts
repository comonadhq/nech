export interface HistoryQueue {
  readonly requestReload: () => Promise<void>;
  readonly requestOlderPage: () => Promise<void>;
  readonly runDue: () => Promise<void>;
  readonly dropReload: () => void;
}

export function createHistoryQueue(options: {
  readonly isSeeking: () => boolean;
  readonly reload: () => Promise<"done" | "failed">;
  readonly loadOlderPage: () => Promise<void>;
}): HistoryQueue {
  let isReloadDue = false;
  let isOlderPageDue = false;
  let isRunning = false;

  async function runDue(): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    try {
      while (isOlderPageDue || (isReloadDue && !options.isSeeking())) {
        if (isOlderPageDue) {
          isOlderPageDue = false;
          await options.loadOlderPage();
          continue;
        }
        isReloadDue = false;
        if ((await options.reload()) === "done") continue;
        isReloadDue = true;
        if (!isOlderPageDue) return;
      }
    } finally {
      isRunning = false;
    }
  }

  return {
    requestReload: () => {
      isReloadDue = true;
      return runDue();
    },
    requestOlderPage: () => {
      isOlderPageDue = true;
      return runDue();
    },
    runDue,
    dropReload: () => {
      isReloadDue = false;
    },
  };
}
