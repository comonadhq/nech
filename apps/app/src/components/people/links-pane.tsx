"use client";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  CompactButton,
  PaneSection,
} from "@nech/ui";
import { ChevronDown, Link2 } from "lucide-react";
import * as React from "react";
import type { InvitationRow } from "../../lib/contacts-model";
import { capitalize } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useShownItem } from "../home/decision-store";
import { DetailFailure } from "../list-page/detail-states";
import { PaneFrame } from "../list-page/pane-frame";
import { useFocusAfterAct } from "./guest-focus";
import { ClosableFailure } from "./guest-parts";
import { GuestQuestion } from "./guest-question";
import {
  describeAccessFailure,
  describeRights,
  type AccessItem,
  type QuestionWords,
} from "./guest-words";
import {
  describeLink,
  describeLinkTimes,
  groupLinks,
  LINK_STATE_WORDS,
  nameLinkChat,
  nameLinkItem,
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
  return (
    <li className="py-3 text-ink" data-testid="invite-link">
      <div className="flex min-w-0 items-center gap-2">
        <h4 className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {capitalize(nameLinkChat(view, link))}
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
          aria-label={nameLinkItem(view, link).itemName}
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
        <p className="text-ink-secondary">
          There is no invite link to a channel that you manage.
        </p>
        {invite}
      </div>
    );
  return (
    <>
      <PaneSection title="Open" fact={open.length}>
        {open.length === 0 ? (
          <div className="grid justify-items-start gap-3">
            <p className="text-ink-secondary">
              No link to a channel that you manage is open now.
            </p>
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

function LinkIsShown({ item }: { readonly item: AccessItem }): null {
  useShownItem(item);
  return null;
}

const askBeforeStop = (
  view: WorkspaceShellView,
  link: InvitationRow,
): QuestionWords => ({
  title: `Stop the link to ${nameLinkChat(view, link)}?`,
  text: "After this, nobody can come in with this link. To invite somebody later, make a new link.",
  button: "Stop link",
  look: "danger",
});

export function LinksPane({
  view,
  headingRef,
  nowMs,
  onClose,
  mayManage,
  links,
  managed,
  isBusy,
  failures,
  onFailureClosed,
  onStop,
  hasReadFailed,
  onRetry,
  onInvite,
}: LinksPaneProps): React.JSX.Element {
  const [askedId, ask] = React.useState<string | null>(null);
  const groups = links === undefined ? null : groupLinks(links, nowMs);
  const asked = groups?.open.find(({ link }) => link.id === askedId);
  const insideRef = useFocusAfterAct(isBusy, String(groups?.open.length));
  const focusInside = () => insideRef.current?.focus({ preventScroll: true });
  const items = new Map<string, AccessItem>(
    [
      ...(groups?.open ?? []).map(({ link }) => nameLinkItem(view, link)),
      ...failures,
    ].map((item) => [item.itemId, item]),
  );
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
        {[...items.values()].map((item) => (
          <LinkIsShown key={item.itemId} item={item} />
        ))}
        {failures.map((failure) => (
          <ClosableFailure
            key={failure.itemId}
            text={describeAccessFailure(failure)}
            closeName={`Dismiss, ${failure.itemName}`}
            onClose={() => {
              onFailureClosed(failure.itemId);
              focusInside();
            }}
          />
        ))}
        {!mayManage ? (
          <p className="mt-4 text-ink-secondary">
            Only a person who manages a channel can see invite links.
          </p>
        ) : groups === null ? (
          <div className="mt-4">
            {hasReadFailed ? (
              <DetailFailure
                reason="Nech could not read the links."
                onRetry={() => {
                  onRetry();
                  focusInside();
                }}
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
        question={asked === undefined ? null : askBeforeStop(view, asked.link)}
        isBusy={isBusy}
        onClose={() => ask(null)}
        onConfirm={() => {
          if (asked !== undefined) void onStop(asked.link);
        }}
      />
    </PaneFrame>
  );
}
