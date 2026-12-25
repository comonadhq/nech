"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";
import {
  keepElementsVisibleInScrollAncestors,
  watchUserInputDuringAsyncAction,
  type UserInputWatcher,
} from "../lib/scroll-visibility";
import { Badge } from "./badge";
import { Button } from "./button";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

export interface CopyCodeBlockProps {
  readonly label: string;
  readonly code: string;
  readonly language?: string | undefined;
  readonly testId?: string | undefined;
  readonly resetKey?: number | undefined;
  readonly className?: string | undefined;
}

interface CopyStatusState {
  readonly kind: "idle" | "copied" | "failed";
  readonly revision: number;
  readonly keepInView: boolean;
}

const IDLE_COPY_STATUS: CopyStatusState = {
  kind: "idle",
  revision: 0,
  keepInView: false,
};

export function CopyCodeBlock({
  label,
  code,
  language,
  testId,
  resetKey = 0,
  className,
}: CopyCodeBlockProps): React.JSX.Element {
  const [status, setStatus] = React.useState<CopyStatusState>(IDLE_COPY_STATUS);
  const [portalTarget, setPortalTarget] = React.useState<HTMLElement | null>(
    null,
  );
  const headerRef = React.useRef<HTMLDivElement | null>(null);
  const statusRef = React.useRef<HTMLDivElement | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingInputWatcherRef = React.useRef<UserInputWatcher | null>(null);
  const mountedRef = React.useRef(true);
  const attemptIdRef = React.useRef(0);

  React.useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (status.kind === "idle" || !status.keepInView) return;
    const notice = statusRef.current;
    if (notice === null) return;
    return keepElementsVisibleInScrollAncestors(notice, headerRef.current);
  }, [status.kind, status.revision, status.keepInView]);

  React.useEffect(() => {
    attemptIdRef.current += 1;
    pendingInputWatcherRef.current?.stop();
    pendingInputWatcherRef.current = null;
    setStatus((current) =>
      current.kind === "idle"
        ? current
        : { kind: "idle", revision: current.revision, keepInView: false },
    );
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
      pendingInputWatcherRef.current?.stop();
      pendingInputWatcherRef.current = null;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  async function handleCopy(): Promise<void> {
    const attemptId = ++attemptIdRef.current;
    pendingInputWatcherRef.current?.stop();
    pendingInputWatcherRef.current = null;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    let inputWatcher: UserInputWatcher | null = null;
    try {
      const clipboard =
        typeof navigator === "undefined" ? undefined : navigator.clipboard;
      if (
        clipboard === undefined ||
        clipboard === null ||
        typeof clipboard.writeText !== "function"
      ) {
        if (mountedRef.current && attemptIdRef.current === attemptId) {
          setStatus((current) => ({
            kind: "failed",
            revision: current.revision + 1,
            keepInView: true,
          }));
        }
        return;
      }
      inputWatcher = watchUserInputDuringAsyncAction();
      pendingInputWatcherRef.current = inputWatcher;
      await clipboard.writeText(code);
      if (!mountedRef.current || attemptIdRef.current !== attemptId) {
        return;
      }
      const keepInView = !inputWatcher.hasUserInteracted();
      setStatus((current) => ({
        kind: "copied",
        revision: current.revision + 1,
        keepInView,
      }));
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        if (mountedRef.current && attemptIdRef.current === attemptId) {
          setStatus((current) => ({
            kind: "idle",
            revision: current.revision,
            keepInView: false,
          }));
        }
        timerRef.current = null;
      }, 2000);
    } catch {
      if (mountedRef.current && attemptIdRef.current === attemptId) {
        const keepInView =
          inputWatcher === null || !inputWatcher.hasUserInteracted();
        setStatus((current) => ({
          kind: "failed",
          revision: current.revision + 1,
          keepInView,
        }));
      }
    } finally {
      if (inputWatcher !== null) {
        inputWatcher.stop();
        if (pendingInputWatcherRef.current === inputWatcher) {
          pendingInputWatcherRef.current = null;
        }
      }
    }
  }

  const statusText =
    status.kind === "copied"
      ? `${label} copied to clipboard.`
      : status.kind === "failed"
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
      <div
        ref={headerRef}
        className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface-subtle px-3 py-2"
      >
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
          aria-label={`${status.kind === "copied" ? "Copied" : "Copy"} ${label}`}
          data-testid={
            testId !== undefined ? `${testId}-copy` : "copy-code-button"
          }
          onClick={() => void handleCopy()}
        >
          {status.kind === "copied" ? "Copied" : "Copy"}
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
          status.kind === "idle"
            ? "sr-only"
            : "border-b border-edge bg-surface px-3 py-1.5 text-xs text-ink-muted",
        )}
      >
        {statusText !== "" ? (
          <span key={status.revision}>{statusText}</span>
        ) : null}
      </div>
      <pre className="m-0 max-w-full overflow-x-hidden whitespace-pre-wrap break-words wrap-anywhere rounded-none bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
      {portalTarget !== null
        ? createPortal(
            <div aria-live="polite" className="sr-only">
              {statusText !== "" ? (
                <span key={status.revision}>{statusText}</span>
              ) : null}
            </div>,
            portalTarget,
          )
        : null}
    </div>
  );
}
