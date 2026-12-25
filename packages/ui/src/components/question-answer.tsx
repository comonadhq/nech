import { ArrowRight } from "lucide-react";
import * as React from "react";
import { cn } from "../lib/cn";
import { hasContent } from "../lib/has-content";
import { ANY_DIRECTION, CONTROL_TEXT, DETAIL_TEXT } from "../lib/list-text";
import { AGE_WIDTH } from "./list-columns";
import {
  renderRowLink,
  ROW_CLASS,
  ROW_LINE_CLASS,
  type RowLinkProps,
} from "./list-row";

export interface QuestionAnswerProps {
  readonly question: string;
  readonly askedBy: React.ReactNode;
  readonly askedSign?: React.ReactNode;
  readonly answer?: React.ReactNode;
  readonly answeredBy?: React.ReactNode;
  readonly answeredSign?: React.ReactNode;
  readonly emptyText?: string | undefined;
  readonly source?: React.ReactNode;
  readonly age?: React.ReactNode;
}

const FACT_CLASS = cn("text-ink-muted", DETAIL_TEXT);
const SOURCE_CLASS = cn(
  FACT_CLASS,
  "min-w-0 truncate touch:-my-3 touch:py-3 [&_:is(a,button)]:relative [&_:is(a,button)]:z-10 touch:[&_:is(a,button)]:-my-3 touch:[&_:is(a,button)]:inline-block touch:[&_:is(a,button)]:py-3",
);

function AnswerText({
  id,
  className,
  answer,
  emptyText,
}: Pick<QuestionAnswerProps, "answer" | "emptyText"> & {
  readonly id?: string | undefined;
  readonly className?: string | undefined;
}): React.JSX.Element {
  const isAnswered = hasContent(answer);
  return (
    <div
      id={id}
      data-slot="answer"
      className={cn(
        "min-w-0 wrap-anywhere",
        ANY_DIRECTION,
        isAnswered ? "font-medium text-ink" : "text-ink-muted",
        CONTROL_TEXT,
        className,
      )}
    >
      {isAnswered ? answer : emptyText}
    </div>
  );
}

type WhoProps = Pick<
  QuestionAnswerProps,
  "askedBy" | "askedSign" | "answeredBy" | "answeredSign"
> & {
  readonly className?: string | undefined;
  readonly signClassName?: string | undefined;
};

function WhoAskedWhom({
  askedBy,
  askedSign,
  answeredBy,
  answeredSign,
  className,
  signClassName,
}: WhoProps): React.JSX.Element {
  const signClass = cn("inline-flex shrink-0", signClassName);
  return (
    <div
      data-slot="who-asked-whom"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-1.5 wrap-anywhere text-ink-secondary",
        DETAIL_TEXT,
        className,
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        {hasContent(askedSign) ? (
          <span className={signClass}>{askedSign}</span>
        ) : null}
        <span className="min-w-0">{askedBy}</span>
      </span>
      {hasContent(answeredBy) ? (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ArrowRight
            aria-hidden="true"
            className={cn("h-3 w-3 shrink-0 text-ink-muted", signClassName)}
          />
          {hasContent(answeredSign) ? (
            <span className={signClass}>{answeredSign}</span>
          ) : null}
          <span className="min-w-0">{answeredBy}</span>
        </span>
      ) : null}
    </div>
  );
}

export function QuestionAnswer({
  question,
  answer,
  emptyText,
  source,
  age,
  ...who
}: QuestionAnswerProps): React.JSX.Element {
  return (
    <div
      data-slot="question-answer"
      className="grid gap-y-0.5 py-2 first-of-type:pt-0"
    >
      <div className="flex min-w-0 items-baseline gap-3">
        <p
          className={cn(
            "min-w-0 flex-1 wrap-anywhere text-ink-muted",
            ANY_DIRECTION,
            CONTROL_TEXT,
          )}
        >
          {question}
        </p>
        <span className={cn(FACT_CLASS, "shrink-0 tabular-nums")}>{age}</span>
      </div>
      <AnswerText answer={answer} emptyText={emptyText} />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <WhoAskedWhom {...who} />
        {hasContent(source) ? (
          <div className={SOURCE_CLASS}>{source}</div>
        ) : null}
      </div>
    </div>
  );
}

export interface QuestionAnswerRowProps extends QuestionAnswerProps {
  readonly id: string;
  readonly link: React.ReactElement<RowLinkProps>;
  readonly cells?: React.ReactNode;
  readonly isCurrent?: boolean | undefined;
}

function LineSign({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <span className="hidden h-[1lh] w-5 shrink-0 items-center justify-center touch:w-7 @min-[46rem]/list:flex">
      {children}
    </span>
  );
}

const LINE_CLASS = cn("min-w-0 gap-2 @min-[46rem]/list:flex", CONTROL_TEXT);

export function QuestionAnswerRow({
  id,
  link,
  question,
  answer,
  emptyText,
  source,
  cells,
  age,
  isCurrent = false,
  ...who
}: QuestionAnswerRowProps): React.JSX.Element {
  const answerId = React.useId();
  const hasSigns = hasContent(who.askedSign) || hasContent(who.answeredSign);
  return (
    <li
      data-slot="question-answer-row"
      data-current={isCurrent}
      className={cn(
        ROW_CLASS,
        ROW_LINE_CLASS,
        "min-h-(--nech-size-row-two) py-2 after:left-4 @max-[46rem]/list:flex-wrap @max-[46rem]/list:gap-x-3 @min-[32rem]/list:after:hidden",
      )}
    >
      <div className="@max-[46rem]/list:contents @min-[46rem]/list:min-w-0 @min-[46rem]/list:flex-1 @min-[46rem]/list:self-start @min-[46rem]/list:pr-4">
        <div className={cn(LINE_CLASS, "@max-[46rem]/list:basis-full")}>
          {hasSigns ? <LineSign>{who.askedSign}</LineSign> : null}
          {renderRowLink(link, {
            id,
            text: question,
            isCurrent,
            describedBy: answerId,
            className:
              "block min-w-0 scroll-mb-40 truncate text-ink-muted @max-[46rem]/list:mr-14",
          })}
        </div>
        <div className={cn(LINE_CLASS, "@max-[46rem]/list:contents")}>
          {hasSigns ? <LineSign>{who.answeredSign}</LineSign> : null}
          <AnswerText
            id={answerId}
            answer={answer}
            emptyText={emptyText}
            className="@max-[46rem]/list:basis-full"
          />
          {hasContent(source) ? (
            <div
              data-slot="answer-source"
              className={cn(
                SOURCE_CLASS,
                "@max-[46rem]/list:order-1 @min-[46rem]/list:max-w-40 @min-[46rem]/list:shrink-0 @min-[46rem]/list:self-end @min-[46rem]/list:leading-[1lh]",
              )}
            >
              {source}
            </div>
          ) : null}
        </div>
      </div>
      <WhoAskedWhom
        {...who}
        signClassName="@min-[46rem]/list:hidden"
        className="@min-[46rem]/list:w-44 @min-[46rem]/list:shrink-0 @min-[46rem]/list:flex-col @min-[46rem]/list:items-start @min-[46rem]/list:gap-y-0.5 @min-[46rem]/list:self-start @min-[46rem]/list:pt-px @min-[46rem]/list:pr-3"
      />
      <div className="hidden items-center self-stretch @min-[46rem]/list:-my-2 @min-[46rem]/list:flex">
        {cells}
      </div>
      <div
        className={cn(
          FACT_CLASS,
          AGE_WIDTH,
          "@max-[46rem]/list:absolute @max-[46rem]/list:top-2 @max-[46rem]/list:right-4 @max-[46rem]/list:pt-px",
        )}
      >
        {age}
      </div>
    </li>
  );
}
