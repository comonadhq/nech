"use client";

import {
  WORKFLOW_STATUS_TAGS,
  type ListAgentReportsResponseDto,
} from "@nech/contracts";
import {
  cn,
  CompactButton,
  FilterChip,
  FilterLine,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PageFact,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  SegmentedControl,
  SegmentedControlItem,
} from "@nech/ui";
import { ListFilter, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import {
  STAGE_LABELS,
  type HomePage,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import { namePartyFor } from "../../lib/sender-person";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { FramePageBar } from "../chrome/frame-page-bar";
import { Choice } from "../workspace-chrome";
import {
  formatConversationName,
  isChatOfPerson,
} from "../list-page/conversation-name";

const EVERY = "every";
const NO_FILTER = { ai: null, conversation: null, stage: null } as const;

export interface HomeFilterProps {
  readonly view: WorkspaceShellView;
  readonly filters: ReportFilters;
  readonly hasFilter: boolean;
  readonly choices:
    Pick<ListAgentReportsResponseDto, "ais" | "conversations"> | undefined;
  readonly onChange: (next: Partial<ReportFilters>) => void;
}

function WhoseSwitch({
  filters,
  onChange,
}: Pick<HomeFilterProps, "filters" | "onChange">): React.JSX.Element {
  return (
    <SegmentedControl<"mine" | "all">
      density="bar"
      aria-label="Whose AI"
      value={filters.whose}
      onValueChange={(whose) => {
        if (whose !== null) onChange({ whose, ...NO_FILTER });
      }}
    >
      <SegmentedControlItem value="mine">For you</SegmentedControlItem>
      <SegmentedControlItem value="all">All AI</SegmentedControlItem>
    </SegmentedControl>
  );
}

function FilterPopover({
  view,
  filters,
  choices,
  onChange,
  hasFilter,
  hasSwitch,
  trigger,
}: HomeFilterProps & {
  readonly hasSwitch: boolean;
  readonly trigger: React.ReactNode;
}): React.JSX.Element {
  return (
    <Popover>
      {trigger}
      <PopoverContent className="space-y-3">
        <PopoverTitle>Filter</PopoverTitle>
        {hasSwitch ? (
          <WhoseSwitch filters={filters} onChange={onChange} />
        ) : null}
        <Choice
          label="AI"
          value={filters.ai ?? EVERY}
          options={[
            { id: EVERY, label: "Every AI" },
            ...(choices?.ais ?? []).map((ai) => ({
              id: ai.participantId,
              label: namePartyFor(view.viewer.participantId, ai),
            })),
          ]}
          onChange={(ai) => onChange({ ai: ai === EVERY ? null : ai })}
        />
        <Choice
          label="Channel"
          value={filters.conversation ?? EVERY}
          options={[
            { id: EVERY, label: "Every chat" },
            ...(choices?.conversations ?? [])
              .filter(
                (conversation) =>
                  conversation.channelSlug !== null ||
                  isChatOfPerson(conversation, view),
              )
              .map((conversation) => ({
                id: conversation.conversationId,
                label: formatConversationName(conversation, view),
              })),
          ]}
          onChange={(id) =>
            onChange({ conversation: id === EVERY ? null : id })
          }
        />
        <Choice
          label="Stage"
          value={filters.stage ?? EVERY}
          options={[
            { id: EVERY, label: "Every stage" },
            ...WORKFLOW_STATUS_TAGS.map((tag) => ({
              id: tag,
              label: STAGE_LABELS[tag],
            })),
          ]}
          onChange={(id) =>
            onChange({
              stage: WORKFLOW_STATUS_TAGS.find((tag) => tag === id) ?? null,
            })
          }
        />
        {hasFilter ? (
          <CompactButton
            variant="secondary"
            size="form"
            onClick={() => onChange(NO_FILTER)}
          >
            Clear filters
          </CompactButton>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function describeNeeds(count: number): { value?: number; label: string } {
  if (count === 0) return { label: "Nothing needs you" };
  return { value: count, label: count === 1 ? "needs you" : "need you" };
}

export function HomeBar({
  titleRef,
  needs,
  counts,
  onAddAi,
  onAsk,
  ...filter
}: HomeFilterProps & {
  readonly titleRef: React.Ref<HTMLHeadingElement>;
  readonly needs: number | null;
  readonly counts: HomePage["counts"] | undefined;
  readonly onAddAi: (() => void) | null;
  readonly onAsk: (() => void) | null;
}): React.JSX.Element {
  const base = `/w/${filter.view.workspace.slug}`;
  const makeMore = (hasAsk: boolean) => (
    <Menu>
      <MenuTrigger
        render={
          <CompactButton variant="ghost" size="bar-icon" aria-label="More">
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </CompactButton>
        }
      />
      <MenuContent>
        {hasAsk && onAsk !== null ? (
          <MenuItem onSelect={onAsk}>Ask a question</MenuItem>
        ) : null}
        <MenuItem render={<Link href={`${base}/work?view=approvals`} />}>
          All approvals
        </MenuItem>
        <MenuItem render={<Link href={`${base}/knowledge`} />}>
          All questions
        </MenuItem>
        {onAddAi === null ? null : (
          <MenuItem onSelect={onAddAi}>Add your AI</MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
  return (
    <FramePageBar
      title="Home"
      wayOut="tabs"
      hasSearch
      titleRef={titleRef}
      facts={
        needs === null ? null : (
          <>
            <span
              data-testid="home-summary"
              className={cn(
                "contents",
                needs === 0 ? "@max-[26rem]/page:hidden" : null,
              )}
            >
              <PageFact {...describeNeeds(needs)} />
            </span>
            <span className="contents @max-[40rem]/page:hidden">
              {counts === undefined || counts.in_progress === 0 ? null : (
                <PageFact value={counts.in_progress} label="in progress" />
              )}
              {counts === undefined || counts.quiet === 0 ? null : (
                <PageFact value={counts.quiet} label="silent" />
              )}
            </span>
          </>
        )
      }
      actions={
        <>
          {onAsk === null ? null : (
            <CompactButton variant="secondary" onClick={onAsk}>
              Ask
            </CompactButton>
          )}
          {makeMore(false)}
        </>
      }
      narrowActions={
        <>
          <FilterPopover
            {...filter}
            hasSwitch
            trigger={
              <PopoverTrigger
                render={
                  <CompactButton
                    variant="ghost"
                    size="bar-icon"
                    aria-label="Filter"
                  >
                    <ListFilter aria-hidden="true" className="h-5 w-5" />
                  </CompactButton>
                }
              />
            }
          />
          {makeMore(true)}
        </>
      }
    />
  );
}

export function HomeFilterLine({
  columns,
  isPhone,
  onRemoved,
  ...filter
}: HomeFilterProps & {
  readonly columns: React.ReactNode;
  readonly isPhone: boolean;
  readonly onRemoved: () => void;
}): React.JSX.Element {
  const { filters, choices, view, onChange } = filter;
  const ai = choices?.ais.find(
    ({ participantId }) => participantId === filters.ai,
  );
  const conversation = choices?.conversations.find(
    ({ conversationId }) => conversationId === filters.conversation,
  );
  const chips: readonly {
    readonly label: string;
    readonly off: Partial<ReportFilters>;
  }[] = [
    ...(isPhone && filters.whose === "all"
      ? [{ label: "All AI", off: { whose: "mine" as const, ...NO_FILTER } }]
      : []),
    ...(filters.ai === null
      ? []
      : [
          {
            label:
              ai === undefined
                ? "One AI"
                : namePartyFor(view.viewer.participantId, ai),
            off: { ai: null },
          },
        ]),
    ...(filters.conversation === null
      ? []
      : [
          {
            label:
              conversation === undefined
                ? "One chat"
                : formatConversationName(conversation, view),
            off: { conversation: null },
          },
        ]),
    ...(filters.stage === null
      ? []
      : [{ label: STAGE_LABELS[filters.stage], off: { stage: null } }]),
  ];
  return (
    <FilterLine
      switcher={<WhoseSwitch filters={filters} onChange={onChange} />}
      filter={
        <FilterPopover
          {...filter}
          hasSwitch={false}
          trigger={
            <PopoverTrigger
              render={
                <CompactButton variant="ghost">
                  <ListFilter aria-hidden="true" className="h-3.5 w-3.5" />
                  Filter
                </CompactButton>
              }
            />
          }
        />
      }
      chips={chips.map(({ label, off }) => (
        <FilterChip
          key={label}
          label={label}
          removeLabel={`Remove the filter ${label}`}
          onRemove={() => {
            onChange(off);
            onRemoved();
          }}
        />
      ))}
      columns={columns}
    />
  );
}
