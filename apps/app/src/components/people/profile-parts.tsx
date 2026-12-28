import { topicLabel, type ParticipantProfileDto } from "@nech/contracts";
import { CompactButton, PaneSection } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import { showStoredText } from "../../lib/approval-text";
import { buildPeopleHref } from "../../lib/people-address";

export function PaneRow({
  lead,
  title,
  end,
  href,
  onOpen,
}: {
  readonly lead: React.ReactNode;
  readonly title: string;
  readonly end?: React.ReactNode;
  readonly href: string;
  readonly onOpen?: () => void;
}): React.JSX.Element {
  return (
    <li className="flex min-h-7 items-center gap-2 touch:min-h-10">
      <span className="grid w-5 shrink-0 place-items-center touch:w-7">
        {lead}
      </span>
      <Link
        href={href}
        prefetch={false}
        className="min-w-0 flex-1 truncate py-1 text-ink hover:underline touch:py-2.5"
        onClick={(event) => {
          if (onOpen === undefined) return;
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        {title}
      </Link>
      <span className="max-w-1/2 shrink-0 truncate text-xs text-ink-muted tabular-nums touch:text-sm">
        {end}
      </span>
    </li>
  );
}

export interface PaneChip {
  readonly id: string;
  readonly label: string;
  readonly href: string;
}

export function Chips({
  chips,
}: {
  readonly chips: readonly PaneChip[];
}): React.JSX.Element | null {
  return chips.length === 0 ? null : (
    <ul className="flex flex-wrap gap-1.5 touch:gap-2">
      {chips.map(({ id, label, href }) => (
        <li key={id} className="max-w-full">
          <Link
            href={href}
            prefetch={false}
            className="block rounded-md bg-canvas px-2 py-1 text-ink [overflow-wrap:anywhere] hover:bg-surface-hover touch:py-2.5"
          >
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function SeeAll({
  href,
  what,
  label = "All",
}: {
  readonly href: string;
  readonly what: string;
  readonly label?: "All" | "See all";
}): React.JSX.Element {
  return (
    <CompactButton
      variant="ghost"
      className="touch:min-h-11"
      aria-label={`${label} ${what}`}
      render={<Link href={href} prefetch={false} />}
    >
      {label}
    </CompactButton>
  );
}

export function PartFailed({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry: () => void;
}): React.JSX.Element {
  return (
    <p className="flex flex-wrap items-center gap-2 text-ink-secondary">
      {text}
      <CompactButton variant="secondary" size="form" onClick={onRetry}>
        Try again
      </CompactButton>
    </p>
  );
}

export function Topics({
  title,
  workspaceSlug,
  profile: { description, knowledgeDomains, capabilities },
  empty,
  end,
  children,
}: {
  readonly title: string;
  readonly workspaceSlug: string;
  readonly profile: Pick<
    ParticipantProfileDto,
    "description" | "knowledgeDomains" | "capabilities"
  >;
  readonly empty: string | null;
  readonly end?: React.ReactNode;
  readonly children?: React.ReactNode;
}): React.JSX.Element | null {
  const isEmpty = description === null && knowledgeDomains.length === 0;
  if (
    isEmpty &&
    empty === null &&
    capabilities.length === 0 &&
    children === undefined
  )
    return null;
  return (
    <PaneSection title={title} end={end}>
      <div className="grid gap-2">
        {isEmpty && empty !== null ? (
          <p className="text-ink-secondary">{empty}</p>
        ) : null}
        {description === null ? null : (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
            {showStoredText(description)}
          </p>
        )}
        <Chips
          chips={knowledgeDomains.map((topic) => ({
            id: topic,
            label: topicLabel(topic),
            href: buildPeopleHref(workspaceSlug, { about: topicLabel(topic) }),
          }))}
        />
        {capabilities.length === 0 ? null : (
          <p className="text-ink-secondary">
            Skills that a task can ask for: {capabilities.join(", ")}
          </p>
        )}
        {children}
      </div>
    </PaneSection>
  );
}
