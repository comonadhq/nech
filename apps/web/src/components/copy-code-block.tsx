"use client";

import { Button } from "@nech/ui";
import * as React from "react";

export interface CopyCodeBlockProps {
  readonly label: string;
  readonly code: string;
  readonly language?: string | undefined;
  readonly testId?: string | undefined;
  readonly resetKey?: number | undefined;
}

export function CopyCodeBlock({
  label,
  code,
  language,
  testId,
  resetKey = 0,
}: CopyCodeBlockProps): React.JSX.Element {
  const [status, setStatus] = React.useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    setStatus("idle");
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [code, resetKey]);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  async function handleCopy(): Promise<void> {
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
        setStatus("failed");
        return;
      }
      await navigator.clipboard.writeText(code);
      setStatus("copied");
      timerRef.current = setTimeout(() => {
        setStatus("idle");
        timerRef.current = null;
      }, 2000);
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div
      data-testid={testId}
      className="my-4 max-w-full overflow-hidden rounded-lg border border-edge bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface-subtle px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink">{label}</span>
          {language !== undefined && language.trim() !== "" ? (
            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-ink-muted">
              {language}
            </span>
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
      <pre className="m-0 max-w-full overflow-x-hidden whitespace-pre-wrap break-words rounded-none bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
      {status !== "idle" ? (
        <div
          aria-live="polite"
          data-testid={
            testId !== undefined ? `${testId}-status` : "copy-code-status"
          }
          className="border-t border-edge bg-surface px-3 py-1.5 text-xs text-ink-muted"
        >
          {status === "copied"
            ? `${label} copied to clipboard.`
            : "Clipboard unavailable. Select and copy manually."}
        </div>
      ) : null}
    </div>
  );
}
