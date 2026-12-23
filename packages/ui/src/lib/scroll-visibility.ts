function getScrollAncestors(target: HTMLElement): HTMLElement[] {
  const ancestors: HTMLElement[] = [];
  let ancestor = target.parentElement;
  while (ancestor !== null) {
    const overflowY = getComputedStyle(ancestor).overflowY;
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "hidden"
    ) {
      ancestors.push(ancestor);
    }
    ancestor = ancestor.parentElement;
  }
  return ancestors;
}

export function isElementVisibleInScrollAncestors(
  target: HTMLElement,
): boolean {
  const rect = target.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    return false;
  }
  for (const ancestor of getScrollAncestors(target)) {
    const bounds = ancestor.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      return false;
    }
  }
  return true;
}

function alignElementsInView(
  primary: HTMLElement,
  secondary: HTMLElement | null,
): void {
  if (!primary.isConnected || typeof primary.scrollIntoView !== "function") {
    return;
  }
  const activeSecondary =
    secondary !== null &&
    secondary.isConnected &&
    typeof secondary.scrollIntoView === "function"
      ? secondary
      : null;
  const primaryVisible = isElementVisibleInScrollAncestors(primary);
  const secondaryVisible =
    activeSecondary === null ||
    isElementVisibleInScrollAncestors(activeSecondary);
  if (primaryVisible && secondaryVisible) {
    return;
  }
  if (!primaryVisible && secondaryVisible) {
    primary.scrollIntoView({
      behavior: "instant",
      block: "nearest",
      inline: "nearest",
    });
  } else if (primaryVisible && !secondaryVisible && activeSecondary !== null) {
    activeSecondary.scrollIntoView({
      behavior: "instant",
      block: "nearest",
      inline: "nearest",
    });
  } else {
    primary.scrollIntoView({
      behavior: "instant",
      block: "center",
      inline: "nearest",
    });
  }
  if (
    !isElementVisibleInScrollAncestors(primary) ||
    (activeSecondary !== null &&
      !isElementVisibleInScrollAncestors(activeSecondary))
  ) {
    primary.scrollIntoView({
      behavior: "instant",
      block: "center",
      inline: "nearest",
    });
  }
}

const USER_SCROLL_CANCEL_EVENTS = [
  "keydown",
  "wheel",
  "pointerdown",
  "touchstart",
] as const;

export interface UserInputWatcher {
  readonly hasUserInteracted: () => boolean;
  readonly stop: () => void;
}

export function watchUserInputDuringAsyncAction(): UserInputWatcher {
  let interacted = false;
  let stopped = false;

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (typeof window === "undefined") return;
    for (const eventName of USER_SCROLL_CANCEL_EVENTS) {
      window.removeEventListener(eventName, markInteracted, true);
    }
  }

  function markInteracted(): void {
    interacted = true;
    stop();
  }

  if (typeof window !== "undefined") {
    for (const eventName of USER_SCROLL_CANCEL_EVENTS) {
      window.addEventListener(eventName, markInteracted, true);
    }
  }

  return {
    hasUserInteracted: () => interacted,
    stop,
  };
}

export function keepElementsVisibleInScrollAncestors(
  primary: HTMLElement,
  secondary: HTMLElement | null,
): () => void {
  alignElementsInView(primary, secondary);

  let disposed = false;
  let reconciling = false;
  const scrollTargets: EventTarget[] = [
    ...getScrollAncestors(primary),
    window,
    document,
  ];

  let rafId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const reconcile = (): void => {
    if (disposed || reconciling) return;
    reconciling = true;
    try {
      alignElementsInView(primary, secondary);
    } finally {
      reconciling = false;
    }
  };

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    for (const target of scrollTargets) {
      target.removeEventListener("scrollend", reconcile);
    }
    for (const eventName of USER_SCROLL_CANCEL_EVENTS) {
      window.removeEventListener(eventName, cleanup, true);
    }
  };

  for (const target of scrollTargets) {
    target.addEventListener("scrollend", reconcile);
  }
  for (const eventName of USER_SCROLL_CANCEL_EVENTS) {
    window.addEventListener(eventName, cleanup, true);
  }
  rafId = requestAnimationFrame(() => {
    rafId = null;
    reconcile();
  });
  timerId = setTimeout(cleanup, 400);

  return cleanup;
}
