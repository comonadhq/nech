"use client";

import { cn, ParticipantAvatar, StateMark } from "@nech/ui";
import { CircleAlert, Store } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { showStoredText } from "../../lib/approval-text";
import type { AiTasks } from "../../lib/ai-tasks";
import { needsPerson, type AiTrouble } from "../../lib/ai-trouble";
import type { DirectoryRow } from "../../lib/people-directory-model";
import { WORK_MARKS } from "../work/work-row-parts";

export function PeopleRowLink({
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
      data-testid="people-row"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onOpen(event);
      }}
    />
  );
}

export function AiSign({ ai }: { readonly ai: DirectoryRow }) {
  return ai.participantKind === "service" ? (
    <Store aria-hidden="true" className="h-4 w-4 text-ink-muted" />
  ) : (
    <ParticipantAvatar
      size="row"
      displayName={ai.name}
      participantId={ai.participantId}
      senderKind={ai.participantKind}
      primaryProvider={ai.primaryProvider}
    />
  );
}

export function Trouble({
  trouble,
  className,
}: {
  readonly trouble: AiTrouble;
  readonly className?: string | undefined;
}) {
  const { text } = trouble;
  if (!needsPerson(trouble))
    return (
      <span className={cn("truncate text-ink-muted", className)}>{text}</span>
    );
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1.5 font-medium text-warning",
        className,
      )}
    >
      <CircleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  );
}

export function describeTasks({ count, first }: AiTasks): string {
  if (first === null)
    return count === 1 ? "1 open task" : `${count} open tasks`;
  const title = showStoredText(first.title);
  return count === 1 ? title : `${title}, ${count - 1} more`;
}

export function WorksOn({ tasks }: { readonly tasks: AiTasks }) {
  const { count, first } = tasks;
  if (first === null)
    return (
      <span className="truncate text-ink-muted">{describeTasks(tasks)}</span>
    );
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <StateMark
        state={WORK_MARKS[first.group]}
        className="h-3.5 w-3.5 shrink-0"
      />
      <span className="truncate">{showStoredText(first.title)}</span>
      {count === 1 ? null : (
        <span className="shrink-0 text-ink-muted">{count - 1} more</span>
      )}
    </span>
  );
}
