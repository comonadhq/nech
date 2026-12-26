import * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { ANY_DIRECTION, CONTROL_TEXT, DETAIL_TEXT } from "../lib/list-text";
import { AGE_WIDTH } from "./list-columns";

export interface RowLinkProps extends React.AriaAttributes {
  readonly className?: string | undefined;
  readonly children?: React.ReactNode;
  readonly "data-list-row"?: string | undefined;
}

export const ROW_CLASS = cn(
  "relative isolate flex items-center overflow-hidden px-4 hover:bg-row-hover data-[current=true]:bg-row-current",
  "data-[current=true]:before:absolute data-[current=true]:before:inset-y-0 data-[current=true]:before:left-0 data-[current=true]:before:w-[3px] data-[current=true]:before:bg-accent",
  "forced-colors:data-[current=true]:outline-2 forced-colors:data-[current=true]:-outline-offset-2 forced-colors:data-[current=true]:before:bg-[Highlight]",
);

export const ROW_LINE_CLASS =
  "not-first:after:absolute not-first:after:top-0 not-first:after:right-0 not-first:after:h-px not-first:after:bg-edge";

const ROW_LINK_CLASS = cn(
  ANY_DIRECTION,
  "scroll-mt-4 scroll-mb-8 outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus-ring forced-colors:focus-visible:after:-outline-offset-4",
);

const LEFT_OF_PANE =
  "@min-[40rem]/page:@max-[60rem]/page:max-w-[calc(100cqw-var(--nech-size-pane)-3.75rem)]";

export interface RowLinkSettings {
  readonly id: string;
  readonly text: string;
  readonly isCurrent: boolean;
  readonly describedBy: string | undefined;
  readonly className: string;
  readonly hiddenText?: string | undefined;
}

export function renderRowLink(
  link: React.ReactElement<RowLinkProps>,
  { id, text, isCurrent, describedBy, className, hiddenText }: RowLinkSettings,
): React.ReactElement {
  return React.cloneElement(
    link,
    {
      className: cn(ROW_LINK_CLASS, className, link.props.className),
      "data-list-row": id,
      "aria-label": undefined,
      "aria-current": isCurrent ? "true" : undefined,
      "aria-describedby": describedBy,
    },
    text,
    hiddenText === undefined ? null : (
      <span className="sr-only left-0">{`, ${hiddenText}`}</span>
    ),
  );
}

export interface ListRowProps {
  readonly id: string;
  readonly title: string;
  readonly link: React.ReactElement<RowLinkProps>;
  readonly state?: string | undefined;
  readonly description?: string | undefined;
  readonly lead?: React.ReactNode;
  readonly quietText?: React.ReactNode;
  readonly aside?: React.ReactNode;
  readonly note?: React.ReactNode;
  readonly narrowNote?: React.ReactNode;
  readonly noteUnderPane?: React.ReactNode;
  readonly cells?: React.ReactNode;
  readonly age?: React.ReactNode;
  readonly end?: React.ReactNode;
  readonly isCurrent?: boolean | undefined;
  readonly isQuiet?: boolean | undefined;
}

export function ListRow({
  id,
  title,
  link,
  state,
  description,
  lead,
  quietText,
  aside,
  note,
  narrowNote,
  noteUnderPane,
  cells,
  age,
  end,
  isCurrent = false,
  isQuiet = false,
}: ListRowProps): React.JSX.Element {
  const descriptionId = React.useId();
  const hasLead = hasContent(lead);
  const hasNote = hasContent(note);
  const hasNarrowNote = hasContent(narrowNote);
  const hasNoteUnderPane = hasContent(noteUnderPane);
  return (
    <li
      data-slot="list-row"
      data-current={isCurrent}
      className={cn(
        ROW_CLASS,
        ROW_LINE_CLASS,
        "@min-[32rem]/list:after:hidden",
        hasLead ? "after:left-11 touch:after:left-13" : "after:left-4",
        hasNote ? "h-(--nech-size-row-two)" : "h-(--nech-size-row-one)",
        hasNarrowNote ? "@max-[32rem]/list:h-(--nech-size-row-two)" : null,
      )}
    >
      {hasLead ? (
        <span className="mr-2 grid w-5 shrink-0 place-items-center touch:w-7">
          {lead}
        </span>
      ) : null}
      <div
        className={cn(
          "min-w-40 flex-1 pr-4",
          hasNarrowNote ? "@max-[32rem]/list:pr-0" : null,
        )}
      >
        <div
          className={cn(
            "flex min-w-0 items-baseline gap-2.5",
            hasNoteUnderPane ? LEFT_OF_PANE : null,
          )}
        >
          {renderRowLink(link, {
            id,
            text: title,
            isCurrent,
            describedBy: description === undefined ? undefined : descriptionId,
            hiddenText: state,
            className: cn(
              "min-w-0 truncate text-ink",
              isQuiet ? "font-normal" : "font-medium",
              CONTROL_TEXT,
            ),
          })}
          {hasNoteUnderPane ? (
            <span
              data-slot="row-note-under-pane"
              className={cn(
                "hidden shrink-0 self-center @min-[40rem]/page:@max-[60rem]/page:flex",
                DETAIL_TEXT,
              )}
            >
              {noteUnderPane}
            </span>
          ) : null}
          {hasContent(quietText) ? (
            <span
              data-slot="row-quiet-text"
              className={cn(
                "min-w-0 flex-1 basis-0 truncate text-ink-muted @max-[60rem]/list:hidden",
                ANY_DIRECTION,
                DETAIL_TEXT,
              )}
            >
              {quietText}
            </span>
          ) : null}
          {hasContent(aside) ? (
            <span
              data-slot="row-aside"
              className={cn(
                "ml-auto max-w-1/2 shrink-0 truncate text-ink-muted @max-[32rem]/list:hidden",
                DETAIL_TEXT,
              )}
            >
              {aside}
            </span>
          ) : null}
        </div>
        {hasNote ? (
          <div
            className={cn(
              "truncate text-ink-muted",
              ANY_DIRECTION,
              DETAIL_TEXT,
              hasNarrowNote ? "@max-[32rem]/list:hidden" : null,
            )}
          >
            {note}
          </div>
        ) : null}
        {hasNarrowNote ? (
          <div
            className={cn(
              "hidden min-w-0 items-center gap-1.5 text-ink-muted @max-[32rem]/list:flex",
              DETAIL_TEXT,
            )}
          >
            {narrowNote}
            <span className="ml-auto shrink-0 pl-2 tabular-nums">{age}</span>
          </div>
        ) : null}
      </div>
      {cells}
      {end === undefined ? (
        <div
          className={cn(
            AGE_WIDTH,
            "text-ink-muted",
            DETAIL_TEXT,
            hasNarrowNote ? "@max-[32rem]/list:hidden" : null,
          )}
        >
          {age}
        </div>
      ) : (
        <div
          data-slot="row-end"
          className="flex shrink-0 items-center gap-1.5 empty:hidden"
        >
          {end}
        </div>
      )}
      {description === undefined ? null : (
        <span id={descriptionId} hidden>
          {description}
        </span>
      )}
    </li>
  );
}
