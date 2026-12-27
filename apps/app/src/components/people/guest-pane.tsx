"use client";

import {
  CompactButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "@nech/ui";
import { Globe, MoreHorizontal } from "lucide-react";
import * as React from "react";
import type { ContactAction } from "../../lib/contacts-model";
import type { GuestRow } from "../../lib/guest-rows";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useShownItem } from "../home/decision-store";
import { PaneFrame } from "../list-page/pane-frame";
import { useFocusAfterAct } from "./guest-focus";
import {
  ClosableFailure,
  GuestAccess,
  GuestFacts,
  GuestIdentity,
  GuestUnread,
} from "./guest-parts";
import { GuestQuestion } from "./guest-question";
import {
  askBefore,
  listGuestActions,
  nameStop,
  nameAccessItem,
  type AskedAction,
} from "./guest-words";
import type { GuestPaneProps } from "./pane-props";

const MENU_ACTIONS = [
  { action: "rotate", label: "Make a new key" },
  { action: "block", label: "Block it" },
  { action: "unblock", label: "Unblock it" },
] as const satisfies readonly {
  readonly action: AskedAction;
  readonly label: string;
}[];

function nameState({ state, mayLetIn, leftAt }: GuestRow): string | undefined {
  switch (state) {
    case "waits":
      return mayLetIn ? "Waits for you" : "Waits for its manager";
    case "in":
      return undefined;
    case "blocked":
      return "Blocked";
    case "ended":
      return leftAt === null ? "No access any more" : "Left the chat";
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

function findChatHref(
  { channels, workspace }: WorkspaceShellView,
  { contact }: GuestRow,
): string | null {
  if (contact === null) return null;
  const channel = channels.find(
    ({ conversationId }) => conversationId === contact.conversationId,
  );
  if (channel === undefined) return null;
  const path = `/w/${workspace.slug}/channels/${channel.slug}`;
  return contact.pinnedThreadRootId === null
    ? path
    : `${path}?thread=${contact.pinnedThreadRootId}`;
}

function MoreActions({
  actions,
  isBusy,
  onAsk,
}: {
  readonly actions: ReadonlySet<ContactAction>;
  readonly isBusy: boolean;
  readonly onAsk: (action: AskedAction) => void;
}): React.JSX.Element | null {
  const inMenu = MENU_ACTIONS.filter(({ action }) => actions.has(action));
  if (inMenu.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <CompactButton
            variant="ghost"
            size="bar-icon"
            aria-label="More actions"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </CompactButton>
        }
      />
      <MenuContent>
        {inMenu.map(({ action, label }) => (
          <MenuItem
            key={action}
            disabled={isBusy}
            onSelect={() => onAsk(action)}
          >
            {label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

export function GuestPane({
  view,
  headingRef,
  nowMs,
  onClose,
  guest,
  read = { kind: "done" },
  isBusy,
  error,
  onErrorClosed,
  onAct,
}: GuestPaneProps): React.JSX.Element {
  const { contact, state, mayLetIn, participantId } = guest;
  useShownItem(nameAccessItem(view.workspace, participantId));
  const [asked, ask] = React.useState<AskedAction | null>(null);
  const insideRef = useFocusAfterAct(isBusy, state);
  const actions = listGuestActions(view, guest);
  const question =
    asked !== null && actions.has(asked) ? askBefore(asked, guest) : null;
  const act = (action: ContactAction) => {
    if (contact !== null) void onAct(contact, action);
  };
  const failure =
    error === null ? null : (
      <ClosableFailure
        className="basis-full"
        text={error}
        onClose={() => {
          onErrorClosed();
          insideRef.current?.focus({ preventScroll: true });
        }}
      />
    );
  const mayStop = actions.has("revoke");
  const stopButton = mayStop ? (
    <CompactButton
      size="form"
      variant={mayLetIn ? "secondary" : "danger-line"}
      disabled={isBusy}
      onClick={() => ask("revoke")}
    >
      {nameStop(guest)}
    </CompactButton>
  ) : null;

  return (
    <PaneFrame
      kind="Guest"
      state={nameState(guest)}
      mark={
        state === "waits" ? (
          mayLetIn ? (
            "need"
          ) : (
            "waiting"
          )
        ) : (
          <Globe
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-ink-muted"
          />
        )
      }
      title={guest.name}
      headingRef={headingRef}
      chatHref={findChatHref(view, guest)}
      more={<MoreActions actions={actions} isBusy={isBusy} onAsk={ask} />}
      onClose={onClose}
      facts={<GuestFacts guest={guest} nowMs={nowMs} />}
      foot={
        mayLetIn ? (
          <>
            {failure}
            <CompactButton
              size="form"
              disabled={isBusy}
              onClick={() => act("approve")}
            >
              Let it in
            </CompactButton>
            {stopButton}
          </>
        ) : null
      }
    >
      <div
        ref={insideRef}
        tabIndex={-1}
        data-testid="guest-pane"
        className="outline-none"
      >
        {contact === null ? (
          <GuestUnread
            read={read}
            onFocusLost={() =>
              insideRef.current?.focus({ preventScroll: true })
            }
          />
        ) : (
          <>
            <GuestAccess view={view} guest={guest} contact={contact} />
            <GuestIdentity
              guest={guest}
              contact={contact}
              mayCheck={actions.has("verifyDomain")}
              isBusy={isBusy}
              onCheck={() => act("verifyDomain")}
            />
          </>
        )}
        {mayLetIn || (failure === null && !mayStop) ? null : (
          <div className="mt-8 grid justify-items-start gap-3 border-t border-edge pt-4">
            {failure}
            {stopButton}
          </div>
        )}
      </div>
      <GuestQuestion
        question={question}
        isBusy={isBusy}
        onClose={() => ask(null)}
        onConfirm={() => {
          if (asked !== null) act(asked);
        }}
      />
    </PaneFrame>
  );
}
