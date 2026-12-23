"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";
import { Badge } from "./badge";
import { Button } from "./button";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

function isNoticeVisibleInScrollAncestors(target: HTMLElement): boolean {
  const rect = target.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    return false;
  }
  let ancestor = target.parentElement;
  while (ancestor !== null) {
    const overflowY = getComputedStyle(ancestor).overflowY;
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "hidden"
    ) {
      const bounds = ancestor.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
        return false;
      }
    }
    ancestor = ancestor.parentElement;
  }
  return true;
}

export interface CopyCodeBlockProps {
  readonly label: string;
  readonly code: string;
  readonly language?: string | undefined;
  readonly testId?: string | undefined;
  readonly resetKey?: number | undefined;
  readonly className?: string | undefined;
}

export function CopyCodeBlock({
  label,
  code,
  language,
  testId,
  resetKey = 0,
  className,
}: CopyCodeBlockProps): React.JSX.Element {
  const [status, setStatus] = React.useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const [portalTarget, setPortalTarget] = React.useState<HTMLElement | null>(
    null,
  );
  const statusRef = React.useRef<HTMLDivElement | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = React.useRef(true);
  const attemptIdRef = React.useRef(0);

  React.useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (status === "idle") return;
    const notice = statusRef.current;
    if (
      notice !== null &&
      notice.isConnected &&
      typeof notice.scrollIntoView === "function" &&
      !isNoticeVisibleInScrollAncestors(notice)
    ) {
      notice.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [status]);

  React.useEffect(() => {
    attemptIdRef.current += 1;
    setStatus("idle");
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [code, resetKey]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      attemptIdRef.current += 1;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  async function handleCopy(): Promise<void> {
    const attemptId = ++attemptIdRef.current;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    try {
      if (
        typeof navigator === "undefined" ||
        navigator.clipboard === undefined ||
        typeof navigator.clipboard.writeText !== "function"
      ) {
        if (mountedRef.current && attemptIdRef.current === attemptId) {
          setStatus("failed");
        }
        return;
      }
      await navigator.clipboard.writeText(code);
      if (!mountedRef.current || attemptIdRef.current !== attemptId) {
        return;
      }
      setStatus("copied");
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        if (mountedRef.current && attemptIdRef.current === attemptId) {
          setStatus("idle");
        }
        timerRef.current = null;
      }, 2000);
    } catch {
      if (mountedRef.current && attemptIdRef.current === attemptId) {
        setStatus("failed");
      }
    }
  }

  const statusText =
    status === "copied"
      ? `${label} copied to clipboard.`
      : status === "failed"
        ? "Clipboard unavailable. Select and copy manually."
        : "";

  return (
    <div
      data-testid={testId}
      className={cn(
        "my-4 max-w-full overflow-hidden rounded-lg border border-edge bg-surface",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface-subtle px-3 py-2">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <span className="break-all text-xs font-semibold text-ink">
            {label}
          </span>
          {language !== undefined && language.trim() !== "" ? (
            <Badge
              tone="neutral"
              className="inline-block max-w-full shrink whitespace-normal break-all rounded px-1.5 py-0.5 font-mono"
            >
              {language}
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={`Copy ${label}`}
          data-testid={
            testId !== undefined ? `${testId}-copy` : "copy-code-button"
          }
          onClick={() => void handleCopy()}
        >
          {status === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <div
        ref={statusRef}
        aria-live={portalTarget === null ? "polite" : undefined}
        data-testid={
          testId !== undefined ? `${testId}-status` : "copy-code-status"
        }
        className={cn(
          "wrap-anywhere",
          status === "idle"
            ? "sr-only"
            : "border-b border-edge bg-surface px-3 py-1.5 text-xs text-ink-muted",
        )}
      >
        {statusText}
      </div>
      <pre className="m-0 max-w-full overflow-x-hidden whitespace-pre-wrap break-words wrap-anywhere rounded-none bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
      {portalTarget !== null
        ? createPortal(
            <div aria-live="polite" className="sr-only">
              {statusText}
            </div>,
            portalTarget,
          )
        : null}
    </div>
  );
}
