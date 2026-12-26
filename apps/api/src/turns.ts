export interface Caller {
  readonly workspaceId: string;
  readonly callerId: string;
}

export interface Held<C extends Caller> {
  readonly callers: readonly C[];
  readonly all: number;
  readonly ofWorkspace: number;
  readonly ofCaller: number;
}

export interface Turns<C extends Caller> {
  readonly take: (
    caller: C,
    signal?: AbortSignal,
  ) => Promise<(() => void) | null>;
  readonly held: () => number;
}

export function createTurns<C extends Caller>({
  isFree,
  waitingOfOneCaller,
  longestWaitMs,
}: {
  readonly isFree: (caller: C, held: Held<C>) => boolean;
  readonly waitingOfOneCaller: number;
  readonly longestWaitMs: number;
}): Turns<C> {
  interface Waiting {
    readonly caller: C;
    readonly serve: () => void;
  }
  const held = new Set<{ readonly caller: C }>();
  const queue = new Set<Waiting>();

  const isSame = (one: C, other: C): boolean =>
    one.workspaceId === other.workspaceId && one.callerId === other.callerId;
  const isFreeFor = (caller: C): boolean => {
    const callers = [...held].map((holder) => holder.caller);
    return isFree(caller, {
      callers,
      all: callers.length,
      ofWorkspace: callers.filter(
        ({ workspaceId }) => workspaceId === caller.workspaceId,
      ).length,
      ofCaller: callers.filter((other) => isSame(other, caller)).length,
    });
  };
  const hold = (caller: C): (() => void) => {
    const holder = { caller };
    held.add(holder);
    return () => {
      if (!held.delete(holder)) return;
      for (const waiting of queue)
        if (isFreeFor(waiting.caller)) waiting.serve();
    };
  };

  return {
    held: () => held.size,
    take: (caller, signal) => {
      if (signal?.aborted === true) return Promise.resolve(null);
      if (isFreeFor(caller)) return Promise.resolve(hold(caller));
      const ownWaiting = [...queue].filter((waiting) =>
        isSame(waiting.caller, caller),
      );
      if (ownWaiting.length >= waitingOfOneCaller) return Promise.resolve(null);
      return new Promise((resolve) => {
        const leave = (giveBack: (() => void) | null): void => {
          queue.delete(waiting);
          clearTimeout(timer);
          signal?.removeEventListener("abort", giveUp);
          resolve(giveBack);
        };
        const giveUp = (): void => leave(null);
        const waiting: Waiting = { caller, serve: () => leave(hold(caller)) };
        const timer = setTimeout(giveUp, longestWaitMs);
        signal?.addEventListener("abort", giveUp, { once: true });
        queue.add(waiting);
      });
    },
  };
}
