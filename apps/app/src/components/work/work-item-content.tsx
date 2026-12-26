"use client";

import { PaneSection } from "@nech/ui";
import type * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import type { ItemSection } from "../../lib/item-content";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkStep } from "../../lib/work-content";
import { PlainParameters } from "../plain-parameters";

const DAY_MS = 86_400_000;

function formatMoment(at: string, nowMs: number): string {
  const date = new Date(at);
  const clock = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  const isToday = date.toDateString() === new Date(nowMs).toDateString();
  if (isToday) return clock;
  const day = new Intl.DateTimeFormat(
    "en-GB",
    nowMs - date.getTime() < 6 * DAY_MS
      ? { weekday: "short" }
      : { day: "numeric", month: "short" },
  ).format(date);
  return `${day} ${clock}`;
}

export function Sections({
  sections,
}: {
  readonly sections: readonly ItemSection[];
}): React.JSX.Element {
  return (
    <>
      {sections.map((section) => (
        <PaneSection key={section.label} title={section.label}>
          {section.kind === "text" ? (
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
              {showHiddenCharacters(section.text)}
            </p>
          ) : (
            <PlainParameters parameters={section.data} isOpen />
          )}
        </PaneSection>
      ))}
    </>
  );
}

export function History({
  steps,
  isCut,
  nowMs,
}: {
  readonly steps: readonly WorkStep[];
  readonly isCut: boolean;
  readonly nowMs: number;
}): React.JSX.Element {
  return (
    <PaneSection title="How it got here">
      {isCut ? (
        <p className="mb-1.5 text-ink-muted">
          These are the newest steps. The chat has the earlier ones.
        </p>
      ) : null}
      <ol className="space-y-1.5" data-testid="work-steps">
        {steps.map(({ id, at, text, note }) => (
          <li key={id} className="flex gap-3">
            <time
              dateTime={at}
              title={`${formatUtcDateTime(at)} UTC`}
              className="w-20 shrink-0 text-ink-muted tabular-nums"
            >
              {formatMoment(at, nowMs)}
            </time>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {text}
              {note === null ? null : (
                <span className="block whitespace-pre-wrap text-ink-secondary [unicode-bidi:plaintext]">
                  {showHiddenCharacters(note)}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </PaneSection>
  );
}
