"use client";

import * as React from "react";
import { contextAbove, wasMovedByPerson } from "../../lib/first-place";
import { resolveSeenSample } from "../../lib/read-position";

const VIEWPORT_SELECTOR = '[data-slot="scroll-area-viewport"]';
const MESSAGE_SELECTOR = "[data-message-id]";
const END_TOLERANCE_PX = 24;
const FOLLOW_MARGIN_PX = 8;
const SEEN_SAMPLE_MS = 250;

export interface MessageView {
  readonly isAtEnd: boolean;
  readonly firstVisibleSequence: string | null;
}

interface HeldPlace {
  readonly anchors: readonly { readonly id: string; readonly top: number }[];
  readonly lastId: string | null;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly isAtEnd: boolean;
}

export interface MessageScroll {
  readonly contentRef: React.RefCallback<HTMLElement>;
  readonly showMessage: (messageId: string) => boolean;
  readonly showEnd: () => void;
  readonly focusView: () => void;
  readonly keepPlaceOfPerson: () => boolean;
}

function viewportOf(content: HTMLElement | null): HTMLElement | null {
  return content?.closest<HTMLElement>(VIEWPORT_SELECTOR) ?? null;
}

function messagesIn(content: HTMLElement): readonly HTMLElement[] {
  return [...content.querySelectorAll<HTMLElement>(MESSAGE_SELECTOR)];
}

function isViewportAtEnd(viewport: HTMLElement): boolean {
  return (
    viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <=
    END_TOLERANCE_PX
  );
}

function offsetIn(viewport: HTMLElement, element: HTMLElement): number {
  return (
    element.getBoundingClientRect().top -
    viewport.getBoundingClientRect().top +
    viewport.scrollTop
  );
}

function visibleBottomOf(viewport: HTMLElement): number {
  const bottom = viewport.getBoundingClientRect().bottom;
  const screen = window.visualViewport;
  return screen === null
    ? bottom
    : Math.min(bottom, screen.offsetTop + screen.height);
}

function isBehindLayer(viewport: HTMLElement): boolean {
  const { left, top, width } = viewport.getBoundingClientRect();
  const middle = (top + visibleBottomOf(viewport)) / 2;
  return [0.1, 0.5, 0.9].every(
    (share) =>
      !viewport.contains(
        document.elementFromPoint(left + width * share, middle),
      ),
  );
}

function endsInView(viewport: HTMLElement, message: HTMLElement): boolean {
  const { bottom } = message.getBoundingClientRect();
  return (
    bottom > viewport.getBoundingClientRect().top &&
    bottom <= visibleBottomOf(viewport) + 1
  );
}

function idsOf(
  messages: readonly HTMLElement[],
  isWanted: (message: HTMLElement) => boolean,
): readonly string[] {
  return messages
    .filter(isWanted)
    .map((message) => message.dataset.messageId ?? "");
}

export function useMessageScroll({
  isReady,
  isUnseen,
  onSeen,
  onViewChange,
}: {
  readonly isReady: boolean;
  readonly isUnseen: (messageId: string, sequence: string) => boolean;
  readonly onSeen: (messageIds: readonly string[]) => void;
  readonly onViewChange?: ((view: MessageView) => void) | undefined;
}): MessageScroll {
  const elementRef = React.useRef<HTMLElement | null>(null);
  const heldRef = React.useRef<HeldPlace | null>(null);
  const [element, setElement] = React.useState<HTMLElement | null>(null);
  const contentRef = React.useCallback((next: HTMLElement | null): void => {
    elementRef.current = next;
    if (next === null) heldRef.current = null;
    setElement(next);
  }, []);
  const candidatesRef = React.useRef<ReadonlySet<string>>(new Set());
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = React.useRef({ isReady, isUnseen, onSeen, onViewChange });
  current.current = { isReady, isUnseen, onSeen, onViewChange };

  const remember = React.useCallback((): void => {
    const content = elementRef.current;
    const viewport = viewportOf(content);
    if (content === null || viewport === null) return;
    const frame = viewport.getBoundingClientRect();
    const messages = messagesIn(content);
    const visible = messages.filter((message) => {
      const rect = message.getBoundingClientRect();
      return rect.bottom > frame.top && rect.top < frame.bottom;
    });
    const isAtEnd = isViewportAtEnd(viewport);
    heldRef.current = {
      anchors: visible.map((message) => ({
        id: message.dataset.messageId ?? "",
        top: offsetIn(viewport, message),
      })),
      lastId: messages.at(-1)?.dataset.messageId ?? null,
      scrollTop: viewport.scrollTop,
      scrollHeight: viewport.scrollHeight,
      clientHeight: viewport.clientHeight,
      isAtEnd,
    };
    const firstBelowTheTop =
      messages.find(
        (message) => message.getBoundingClientRect().bottom > frame.top,
      ) ?? messages.at(-1);
    if (current.current.isReady)
      current.current.onViewChange?.({
        isAtEnd,
        firstVisibleSequence: firstBelowTheTop?.dataset.sequence ?? null,
      });
  }, []);

  const sampleSeen = React.useCallback((): void => {
    if (timerRef.current !== null) return;
    const sample = (): void => {
      timerRef.current = null;
      const content = elementRef.current;
      const viewport = viewportOf(content);
      if (
        content === null ||
        viewport === null ||
        !current.current.isReady ||
        document.visibilityState === "hidden"
      ) {
        candidatesRef.current = new Set();
        return;
      }
      const isCovered = isBehindLayer(viewport);
      const top = viewport.getBoundingClientRect().top;
      const unseen = messagesIn(content).filter((message) =>
        current.current.isUnseen(
          message.dataset.messageId ?? "",
          message.dataset.sequence ?? "0",
        ),
      );
      const sampled = resolveSeenSample({
        sampledBefore: candidatesRef.current,
        inView: isCovered ? [] : idsOf(unseen, (m) => endsInView(viewport, m)),
        leftAtTop: isCovered
          ? []
          : idsOf(unseen, (m) => m.getBoundingClientRect().bottom <= top),
      });
      candidatesRef.current = sampled.inView;
      if (sampled.seen.length > 0) current.current.onSeen(sampled.seen);
      if (sampled.inView.size > 0 || (isCovered && unseen.length > 0)) {
        timerRef.current = setTimeout(sample, SEEN_SAMPLE_MS);
      }
    };
    timerRef.current = setTimeout(sample, 0);
  }, []);

  const hold = React.useCallback((): void => {
    const content = elementRef.current;
    const viewport = viewportOf(content);
    const held = heldRef.current;
    if (content === null || viewport === null || !current.current.isReady) {
      return;
    }
    if (held !== null) {
      const messages = messagesIn(content);
      const byId = new Map(
        messages.map((message) => [message.dataset.messageId, message]),
      );
      const lastIndex = messages.findIndex(
        (message) => message.dataset.messageId === held.lastId,
      );
      const firstNew = lastIndex < 0 ? undefined : messages[lastIndex + 1];
      const focused = document.activeElement;
      const wouldHideFocus =
        firstNew === undefined &&
        focused instanceof HTMLElement &&
        content.contains(focused) &&
        offsetIn(viewport, focused) <
          viewport.scrollHeight - viewport.clientHeight;
      const isFollowing =
        held.isAtEnd &&
        !wouldHideFocus &&
        document.visibilityState !== "hidden" &&
        (viewport.scrollTop >= held.scrollTop - 1 || isViewportAtEnd(viewport));
      if (isFollowing) {
        const end = viewport.scrollHeight - viewport.clientHeight;
        viewport.scrollTop =
          firstNew === undefined
            ? end
            : Math.min(end, offsetIn(viewport, firstNew) - FOLLOW_MARGIN_PX);
      } else {
        const anchor = held.anchors.find(({ id }) => byId.has(id));
        const message = anchor === undefined ? undefined : byId.get(anchor.id);
        if (anchor !== undefined && message !== undefined) {
          const moved = offsetIn(viewport, message) - anchor.top;
          if (Math.abs(moved) >= 1) viewport.scrollTop += moved;
        }
      }
    }
    remember();
    sampleSeen();
  }, [remember, sampleSeen]);

  React.useLayoutEffect(hold);

  React.useEffect(() => {
    const viewport = viewportOf(element);
    if (element === null || viewport === null) return;
    const handleScroll = (): void => {
      const held = heldRef.current;
      const hasNewSize =
        held !== null &&
        (held.scrollHeight !== viewport.scrollHeight ||
          held.clientHeight !== viewport.clientHeight);
      if (hasNewSize && current.current.isReady) {
        hold();
        return;
      }
      remember();
      sampleSeen();
    };
    viewport.style.overflowAnchor = "none";
    viewport.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("visibilitychange", sampleSeen);
    window.visualViewport?.addEventListener("resize", sampleSeen);
    const sizes =
      typeof ResizeObserver === "function" ? new ResizeObserver(hold) : null;
    sizes?.observe(element);
    sizes?.observe(viewport);
    return () => {
      viewport.removeEventListener("scroll", handleScroll);
      document.removeEventListener("visibilitychange", sampleSeen);
      window.visualViewport?.removeEventListener("resize", sampleSeen);
      sizes?.disconnect();
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [element, hold, remember, sampleSeen]);

  const showMessage = React.useCallback(
    (messageId: string): boolean => {
      const content = elementRef.current;
      const viewport = viewportOf(content);
      if (content === null || viewport === null) return false;
      const message = messagesIn(content).find(
        (item) => item.dataset.messageId === messageId,
      );
      if (message === undefined) return false;
      viewport.scrollTop = offsetIn(viewport, message) - contextAbove(viewport);
      remember();
      return true;
    },
    [remember],
  );

  const showEnd = React.useCallback((): void => {
    const viewport = viewportOf(elementRef.current);
    if (viewport === null) return;
    viewport.scrollTop = viewport.scrollHeight;
    remember();
  }, [remember]);

  const focusView = React.useCallback((): void => {
    viewportOf(elementRef.current)?.focus({ preventScroll: true });
  }, []);

  const keepPlaceOfPerson = React.useCallback((): boolean => {
    const viewport = viewportOf(elementRef.current);
    if (viewport === null || !wasMovedByPerson(viewport)) return false;
    remember();
    return true;
  }, [remember]);

  return { contentRef, showMessage, showEnd, focusView, keepPlaceOfPerson };
}
