export const GUEST_COOKIE_LOCK_NAME = "nech.guest.session.cookie";

let fallbackQueueTail: Promise<void> = Promise.resolve();

function getBrowserLockManager(): LockManager | undefined {
  if (typeof navigator === "undefined" || !("locks" in navigator)) {
    return undefined;
  }
  const locks: LockManager | undefined = navigator.locks;
  return typeof locks?.request === "function" ? locks : undefined;
}

async function runWithFallbackMutex<T>(work: () => Promise<T>): Promise<T> {
  const previous = fallbackQueueTail;
  let release: (() => void) | undefined;
  fallbackQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await work();
  } finally {
    release?.();
  }
}

export async function withGuestCookieLock<T>(
  work: () => Promise<T>,
): Promise<T> {
  const lockManager = getBrowserLockManager();
  if (lockManager !== undefined) {
    let workStarted = false;
    try {
      return await lockManager.request(
        GUEST_COOKIE_LOCK_NAME,
        { mode: "exclusive" },
        () => {
          workStarted = true;
          return work();
        },
      );
    } catch (error) {
      if (workStarted) throw error;
    }
  }
  return runWithFallbackMutex(work);
}
