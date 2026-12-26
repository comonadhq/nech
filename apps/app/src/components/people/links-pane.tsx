"use client";

import {
  Alert,
  AlertDescription,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  CompactButton,
  PaneSection,
} from "@nech/ui";
import { ChevronDown, Link2 } from "lucide-react";
import * as React from "react";
import { nameChatForViewer } from "../../lib/guest-rows";
import { capitalize } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { DetailFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { useFocusAfterAct } from "./guest-focus";
import { GuestQuestion } from "./guest-question";
import {
  describeRights,
  writeUtcTime,
  type QuestionWords,
} from "./guest-words";
import {
  describeLink,
  describeLinkTimes,
  groupLinks,
  LINK_STATE_WORDS,
  type LinkGroups,
  type ShownLink,
} from "./links-words";
import type { LinksPaneProps } from "./pane-props";

interface LinkListProps {
  readonly view: WorkspaceShellView;
  readonly managed: ReadonlySet<string>;
  readonly nowMs: number;
  readonly isBusy: boolean;
  readonly onAskStop: (link: ShownLink) => void;
}

const nameChat = (
  view: WorkspaceShellView,
  { link }: Pick<ShownLink, "link">,
): string => nameChatForViewer(view, link.conversationId) ?? "a channel";

function LinkItem({
  shown,
  view,
  managed,
  nowMs,
  isBusy,
  onAskStop,
}: LinkListProps & { readonly shown: ShownLink }): React.JSX.Element {
  const { link, state } = shown;
  const isManager = managed.has(link.conversationId);
  const chat = nameChat(view, shown);
  return (
    <li className="py-3 text-ink" data-testid="invite-link">
      <div className="flex min-w-0 items-center gap-2">
        <h4 className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {capitalize(chat)}
        </h4>
        {state === "open" ? null : (
          <span className="shrink-0 text-ink-muted">
            {LINK_STATE_WORDS[state]}
          </span>
        )}
      </div>
      <p className="mt-1 text-ink-secondary">{describeLink(link, isManager)}</p>
      <p className="mt-1 text-ink-secondary">
        The guest can {describeRights(link.scopes)}.
      </p>
      <p className="mt-1 text-ink-muted">{describeLinkTimes(shown, nowMs)}</p>
      {state === "open" && isManager ? (
        <CompactButton
          size="form"
          variant="danger-line"
          className="mt-2"
          disabled={isBusy}
          aria-label={`Stop link to ${chat}, made ${writeUtcTime(link.createdAt)}`}
          onClick={() => onAskStop(shown)}
        >
          Stop link
        </CompactButton>
      ) : null}
    </li>
  );
}

function LinkList({
  links,
  ...page
}: LinkListProps & {
  readonly links: readonly ShownLink[];
}): React.JSX.Element {
  return (
    <ul role="list" className="divide-y divide-edge">
      {links.map((shown) => (
        <LinkItem key={shown.link.id} shown={shown} {...page} />
      ))}
    </ul>
  );
}

function LinkParts({
  groups: { open, before },
  onInvite,
  ...page
}: LinkListProps & {
  readonly groups: LinkGroups;
  readonly onInvite: (() => void) | null;
}): React.JSX.Element {
  const invite =
    onInvite === null ? null : (
      <CompactButton size="form" variant="secondary" onClick={onInvite}>
        Invite
      </CompactButton>
    );
  if (open.length === 0 && before.length === 0)
    return (
      <div className="mt-4 grid justify-items-start gap-3">
        <p className="text-ink-secondary">There is no invite link yet.</p>
        {invite}
      </div>
    );
  return (
    <>
      <PaneSection title="Open" fact={open.length}>
        {open.length === 0 ? (
          <div className="grid justify-items-start gap-3">
            <p className="text-ink-secondary">No link is open now.</p>
            {invite}
          </div>
        ) : (
          <LinkList links={open} {...page} />
        )}
      </PaneSection>
      {before.length === 0 ? null : (
        <Collapsible className="mt-6">
          <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
            <ChevronDown aria-hidden="true" className="h-4 w-4" />
            Before
            <span className="tabular-nums text-ink-muted">{before.length}</span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <LinkList links={before} {...page} />
          </CollapsiblePanel>
        </Collapsible>
      )}
    </>
  );
}

const askBeforeStop = (
  view: WorkspaceShellView,
  shown: ShownLink,
): QuestionWords => ({
  title: `Stop the link to ${nameChat(view, shown)}?`,
  text: "Nobody can come in with this link any more. To invite somebody later, make a new link.",
  button: "Stop link",
  look: "danger",
});

export function LinksPane({
  view,
  headingRef,
  nowMs,
  onClose,
  links,
  managed,
  isBusy,
  error,
  onStop,
  hasReadFailed,
  onRetry,
  onInvite,
}: LinksPaneProps): React.JSX.Element {
  const [askedId, ask] = React.useState<string | null>(null);
  const groups = links === undefined ? null : groupLinks(links, nowMs);
  const asked = groups?.open.find(({ link }) => link.id === askedId);
  const insideRef = useFocusAfterAct(isBusy, String(groups?.open.length));
  return (
    <PaneFrame
      kind="Invite links"
      mark={
        <Link2 aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-muted" />
      }
      title="Links that let a guest in"
      headingRef={headingRef}
      chatHref={null}
      onClose={onClose}
    >
      <div
        ref={insideRef}
        tabIndex={-1}
        data-testid="links-pane"
        className="outline-none"
      >
        {error === null ? null : (
          <Alert tone="danger" className="mt-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {groups === null ? (
          <div className="mt-4">
            {hasReadFailed ? (
              <DetailFailure
                reason="Nech could not read the links."
                onRetry={onRetry}
              />
            ) : (
              <p className="text-ink-secondary">Loading the links</p>
            )}
          </div>
        ) : (
          <LinkParts
            groups={groups}
            onInvite={onInvite}
            view={view}
            managed={managed}
            nowMs={nowMs}
            isBusy={isBusy}
            onAskStop={({ link }) => ask(link.id)}
          />
        )}
      </div>
      <GuestQuestion
        question={asked === undefined ? null : askBeforeStop(view, asked)}
        isBusy={isBusy}
        onClose={() => ask(null)}
        onConfirm={() => {
          if (asked !== undefined) void onStop(asked.link.id);
        }}
      />
    </PaneFrame>
  );
}
