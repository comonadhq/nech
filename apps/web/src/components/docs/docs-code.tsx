"use client";

import type { CopyCodeProps } from "./copy-code";
import { onFirstUse } from "./first-use";

export function StillCode({ label, language, code }: CopyCodeProps) {
  return (
    <div className="marketing-bakelite docs-code my-4 overflow-hidden rounded-2xl">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-edge bg-surface-subtle px-4 py-2">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold break-all">{label}</span>
          {language === undefined ? null : (
            <span className="max-w-full rounded border border-edge px-1.5 py-0.5 font-mono font-medium break-all text-ink-secondary">
              {language}
            </span>
          )}
        </div>
        <span
          aria-hidden="true"
          className="invisible flex h-8 items-center border px-3 text-xs font-medium"
        >
          Copy
        </span>
      </div>
      <pre className="m-0 bg-surface-subtle p-4 font-mono text-[0.8125rem] leading-relaxed wrap-anywhere whitespace-pre-wrap">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const DocsCode = onFirstUse(
  async () => (await import("./copy-code")).CopyCode,
  StillCode,
);
