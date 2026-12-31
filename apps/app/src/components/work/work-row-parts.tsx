"use client";

import { cn, ParticipantAvatar, type StateMarkState } from "@nech/ui";
import { ArrowLeft, ArrowRight, Ban, Check, Clock, Redo2 } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import type { WorkHint, WorkPersonView } from "../../lib/work-row";
import type { WorkGroupId, WorkRowDto } from "../../lib/work-words";

export const WORK_MARKS: Readonly<Record<WorkGroupId, StateMarkState>> = {
  needs_you: "need",
  in_progress: "moving",
  silent: "silent",
  waits_for_others: "waiting",
  not_started: "new",
  finished: "done",
  closed: "closed",
};

export const UNKNOWN_RESULT = "The result is unknown. Open it, and try again.";

const HINT_ICONS = {
  dependency: null,
  ends: Clock,
  passed_on: Redo2,
  fits: Check,
  closed: null,
  stuck: Ban,
} as const;

export const isReason = (hint: WorkHint | null): hint is WorkHint =>
  hint?.kind === "dependency" ||
  hint?.kind === "ends" ||
  hint?.kind === "stuck";

export function Hint({ hint }: { readonly hint: WorkHint }): React.JSX.Element {
  const Icon = HINT_ICONS[hint.kind];
  return (
    <span className={hint.isUrgent ? "font-medium text-danger" : undefined}>
      {Icon === null ? null : (
        <Icon aria-hidden="true" className="mr-1 inline h-3 w-3 align-[-2px]" />
      )}
      {hint.text}
    </span>
  );
}

export function Name({ name, mustAct }: WorkPersonView): React.JSX.Element {
  return (
    <span
      className={cn(
        name === "You" ? "shrink-0" : "min-w-0 truncate",
        mustAct ? "font-medium text-ink" : "text-ink-muted",
      )}
    >
      {name}
    </span>
  );
}

export function Way({
  starter,
}: {
  readonly starter: WorkPersonView;
}): React.JSX.Element {
  const Icon = starter.mustAct ? ArrowLeft : ArrowRight;
  return (
    <Icon aria-hidden="true" className="h-3 w-3 shrink-0 text-ink-muted" />
  );
}

export function Lead({ row }: { readonly row: WorkRowDto }): React.JSX.Element {
  if (row.holder === null)
    return (
      <span
        aria-hidden="true"
        className="h-5 w-5 rounded-full border border-dashed border-edge-strong touch:h-7 touch:w-7"
      />
    );
  const { displayName, participantId, kind, primaryProvider } = row.holder;
  return (
    <ParticipantAvatar
      size="row"
      displayName={displayName}
      participantId={participantId}
      senderKind={kind}
      primaryProvider={primaryProvider}
    />
  );
}

export function WorkRowLink({
  href,
  onOpen,
  ...props
}: {
  readonly href: string;
  readonly onOpen: (event: { readonly detail: number }) => void;
}): React.JSX.Element {
  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      data-testid="work-row"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onOpen(event);
      }}
    />
  );
}
