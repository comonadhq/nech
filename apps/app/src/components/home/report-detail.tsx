"use client";

import {
  nameMessageFiles,
  readAgentReport,
  type AgentReportDto,
} from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import {
  findLatestReport,
  findWhoIsNeeded,
  foldReportTrace,
  NEED_WORDS,
  REPORT_GROUPS,
  reportThreadHref,
  STAGE_LABELS,
  type ReportMessage,
  type TraceStep,
} from "../../lib/agent-reports-model";
import type { ItemMemory } from "../../lib/item-memory";
import { formatLastContact } from "../../lib/people-directory-model";
import { formatSenderName, namePartyFor } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { indexMentionParticipants } from "../rich-message/rich-inline";
import { RichTextView } from "../rich-message/rich-text-view";
import { GROUP_MARKS } from "./home-rows";
import { PaneFrame } from "../list-page/pane-frame";
import { PaneParty } from "../list-page/pane-party";
import { formatConversationName } from "../list-page/conversation-name";
import { ReportReply } from "./report-reply";
import { useReportThread } from "./use-report-thread";

const NEED_TEXT = {
  mention: "The newest Message mentions you",
  question: "The AI asks a question",
  blocked: "The AI is blocked",
} as const;

function titleOfGroup(group: AgentReportDto["group"]): string {
  return REPORT_GROUPS.find(({ id }) => id === group)?.title ?? "Task";
}

function describeStep(
  step: TraceStep,
  ai: AgentReportDto["ai"],
  viewerParticipantId: string,
): string {
  if (step.kind === "stage")
    return step.count === 1 ? step.title : `${step.title}, ${step.count} times`;
  const name =
    step.last.senderParticipantId === ai.participantId
      ? namePartyFor(viewerParticipantId, ai)
      : formatSenderName(step.last);
  return step.count === 1
    ? `Reply from ${name}`
    : `${step.count} replies from ${name}`;
}

export function ReportDetail({
  report,
  view,
  observedAtMs,
  headingRef,
  drafts,
  onClose,
  onChanged,
}: {
  readonly report: AgentReportDto;
  readonly view: WorkspaceShellView;
  readonly observedAtMs: number;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly drafts: ItemMemory<string>;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const thread = useReportThread({
    workspaceSlug,
    channelSlugs: view.channels.map(({ slug }) => slug),
    report,
  });
  const participantsById = indexMentionParticipants(view.participants);
  const messages = thread.messages ?? [];
  const latest = findLatestReport(messages);
  const newest = messages.findLast(
    ({ message }) => message.status !== "deleted",
  );
  const root = messages[0]?.message;
  const newestThreadMs =
    newest === undefined ? null : Date.parse(newest.message.postedAt);
  const newestListMs = Date.parse(report.newestAt);
  const isThreadNewer =
    newestThreadMs !== null && newestThreadMs > newestListMs;
  const isListNewer = newestThreadMs !== null && newestThreadMs < newestListMs;
  const { refresh: refreshThread } = thread;
  React.useEffect(() => {
    if (isListNewer) void refreshThread();
  }, [isListNewer, newestListMs, refreshThread]);
  const need = isThreadNewer ? null : report.need;
  const nextSource =
    !thread.isComplete || isListNewer
      ? undefined
      : need === null
        ? latest
        : newest;
  const nextContent =
    nextSource === undefined ? null : readAgentReport(nextSource.documents);
  const content =
    latest === undefined ? null : readAgentReport(latest.documents);
  const needWords =
    NEED_WORDS[findWhoIsNeeded(report, view.viewer.participantId)];
  const hasLabels =
    content !== null &&
    (content.facts.length > 0 || content.nextAction !== null);

  const wholeText = ({ message, documents }: ReportMessage) =>
    documents.length === 0 ? (
      <p className="[overflow-wrap:anywhere]">
        {nameMessageFiles(message.blocks)}
      </p>
    ) : (
      documents.map((document, index) => (
        <RichTextView
          key={`${message.id}-${index}`}
          document={document}
          participantsById={participantsById}
        />
      ))
    );

  return (
    <PaneFrame
      kind={need === null ? titleOfGroup(report.group) : needWords.title}
      state={STAGE_LABELS[report.stage]}
      mark={need === null ? GROUP_MARKS[report.group] : "need"}
      title={report.title}
      headingRef={headingRef}
      chatHref={reportThreadHref(workspaceSlug, report)}
      onClose={onClose}
      facts={
        <>
          <PaneParty
            party={report.ai}
            viewerParticipantId={view.viewer.participantId}
            harness={root?.senderHarness ?? null}
          />
          <span className="[overflow-wrap:anywhere]">
            {formatConversationName(report.conversation, view)}
          </span>
          {report.pullRequest === null ? null : (
            <a
              href={report.pullRequest.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline [overflow-wrap:anywhere]"
            >
              {report.pullRequest.label}
            </a>
          )}
        </>
      }
      foot={
        <ReportReply
          workspaceSlug={workspaceSlug}
          workspaceId={view.workspace.id}
          report={report}
          canSend={view.viewer.canSend}
          drafts={drafts}
          onSent={() => {
            void thread.refresh();
            onChanged();
          }}
        />
      }
    >
      <div className="mt-4 space-y-5">
        <section
          aria-label={need === null ? "Next action" : needWords.title}
          data-testid="report-next-action"
          className={
            need === null
              ? "space-y-1 rounded-lg border border-edge bg-surface-subtle px-4 py-3 text-sm text-ink"
              : "space-y-1 rounded-lg border border-warning/25 bg-warning-subtle px-4 py-3 text-sm text-ink"
          }
        >
          <h3 className="font-semibold">
            {need === null
              ? report.nextActionIsLabelled
                ? "Next action"
                : "Last news"
              : `${needWords.title}. ${NEED_TEXT[need]}`}
          </h3>
          {nextContent !== null && nextContent.nextAction !== null ? (
            <RichTextView
              document={{ mode: "rich", blocks: nextContent.nextAction.blocks }}
              participantsById={participantsById}
            />
          ) : need !== null && nextSource !== undefined ? (
            wholeText(nextSource)
          ) : (
            <p className="[overflow-wrap:anywhere]">{report.nextAction}</p>
          )}
        </section>

        {thread.error ? (
          <Alert tone="danger">
            <span>{thread.error}</span>{" "}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void thread.refresh()}
            >
              Try again
            </Button>
          </Alert>
        ) : null}
        {thread.messages === undefined ? (
          thread.error ? null : (
            <p className="text-sm text-ink-secondary">Loading the Thread</p>
          )
        ) : (
          <>
            {thread.isComplete ? null : (
              <p className="text-sm text-ink-secondary">
                This Thread is very long, so the parts below stop before its
                newest replies. Open the Thread to read them.
              </p>
            )}
            {latest === undefined ||
            content === null ||
            !thread.isComplete ? null : (
              <section aria-label="Latest report" data-testid="report-latest">
                <h3 className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                  Latest report
                  <time
                    dateTime={latest.message.postedAt}
                    title={`${formatUtcDateTime(latest.message.postedAt)} UTC`}
                    className="text-xs font-normal text-ink-secondary"
                  >
                    {formatLastContact(latest.message.postedAt, observedAtMs)}
                  </time>
                </h3>
                {hasLabels ? (
                  <div className="space-y-3 text-sm text-ink">
                    <RichTextView
                      document={{
                        mode: "rich",
                        blocks: [
                          { kind: "paragraph", children: content.titleLine },
                        ],
                      }}
                      participantsById={participantsById}
                    />
                    {content.lead.length === 0 ? null : (
                      <RichTextView
                        document={{ mode: "rich", blocks: content.lead }}
                        participantsById={participantsById}
                      />
                    )}
                    <dl className="divide-y divide-edge">
                      {[
                        ...content.facts,
                        ...(nextSource !== latest && content.nextAction !== null
                          ? [content.nextAction]
                          : []),
                      ].map((fact, index) => (
                        <div
                          key={`${fact.label}-${index}`}
                          className="grid gap-1 py-2 sm:grid-cols-[9rem_1fr] sm:gap-4"
                        >
                          <dt className="text-ink-secondary [overflow-wrap:anywhere]">
                            {fact.label}
                          </dt>
                          <dd className="min-w-0">
                            <RichTextView
                              document={{ mode: "rich", blocks: fact.blocks }}
                              participantsById={participantsById}
                            />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ) : (
                  <div className="space-y-2 text-sm text-ink">
                    {wholeText(latest)}
                  </div>
                )}
              </section>
            )}
            <section aria-label="How it got here">
              <h3 className="mb-2 text-sm font-semibold text-ink">
                How it got here
              </h3>
              <ol
                data-testid="report-trace"
                className="space-y-3 border-l-2 border-edge pl-4"
              >
                {foldReportTrace(messages).map((step) => (
                  <li
                    key={step.last.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-ink"
                  >
                    <Link
                      href={reportThreadHref(
                        workspaceSlug,
                        report,
                        step.last.id,
                      )}
                      className="min-w-0 underline-offset-2 hover:underline [overflow-wrap:anywhere]"
                    >
                      {describeStep(step, report.ai, view.viewer.participantId)}
                    </Link>
                    <time
                      dateTime={step.last.postedAt}
                      title={`${formatUtcDateTime(step.last.postedAt)} UTC`}
                      className="shrink-0 text-xs text-ink-secondary"
                    >
                      {formatLastContact(step.last.postedAt, observedAtMs)}
                    </time>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </PaneFrame>
  );
}
