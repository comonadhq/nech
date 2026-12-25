import type * as React from "react";
import {
  countOf,
  foldText,
  isLongText,
  MAX_FOLDED_PARAMETERS,
  type ApprovalParameter,
} from "../lib/approval-text";

function HiddenPart({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <span className="block font-sans text-xs font-medium text-warning">
      … {text}
    </span>
  );
}

export function PlainText({
  text,
  isOpen,
}: {
  readonly text: string;
  readonly isOpen: boolean;
}): React.JSX.Element {
  const folded = !isOpen && isLongText(text) ? foldText(text) : null;
  return (
    <span className="block whitespace-pre-wrap [overflow-wrap:anywhere]">
      {folded === null ? (
        text
      ) : (
        <>
          {folded.start}
          <HiddenPart text={folded.hidden} />
        </>
      )}
    </span>
  );
}

export function PlainParameters({
  parameters,
  isOpen,
}: {
  readonly parameters: readonly ApprovalParameter[];
  readonly isOpen: boolean;
}): React.JSX.Element {
  const shown = isOpen
    ? parameters
    : parameters.slice(0, MAX_FOLDED_PARAMETERS);
  return (
    <div className="rounded-md border border-edge bg-surface-subtle font-mono text-xs">
      <dl className="divide-y divide-edge" data-testid="parameters">
        {shown.map(({ name, text }, index) => (
          <div
            key={index}
            className="grid gap-1 px-3 py-2 sm:grid-cols-[8rem_1fr] sm:gap-3"
          >
            <dt className="min-w-0 text-ink-secondary">
              <PlainText text={name} isOpen={isOpen} />
            </dt>
            <dd className="min-w-0 text-ink">
              <PlainText text={text} isOpen={isOpen} />
            </dd>
          </div>
        ))}
      </dl>
      {shown.length === parameters.length ? null : (
        <div className="border-t border-edge px-3 py-2">
          <HiddenPart
            text={countOf(parameters.length - shown.length, "parameter")}
          />
        </div>
      )}
    </div>
  );
}
