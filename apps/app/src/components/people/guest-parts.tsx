import {
  Alert,
  AlertDescription,
  cn,
  CompactButton,
  PaneSection,
} from "@nech/ui";
import { Globe } from "lucide-react";
import type * as React from "react";
import {
  needsManagerOfEachChannel,
  type ContactRow,
} from "../../lib/contacts-model";
import {
  describeAddress,
  nameInviter,
  type GuestRow,
} from "../../lib/guest-rows";
import { formatLastContact } from "../../lib/people-directory-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { DetailFailure } from "../list-page/detail-states";
import { describeReading, describeRights, writeUtcTime } from "./guest-words";
import type { GuestRead } from "./pane-props";

export function ClosableFailure({
  text,
  closeName = "Dismiss",
  className = "mt-4",
  onClose,
}: {
  readonly text: string;
  readonly closeName?: string;
  readonly className?: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <Alert
      tone="danger"
      className={cn("grid justify-items-start gap-2", className)}
    >
      <AlertDescription className="[overflow-wrap:anywhere]">
        {text}
      </AlertDescription>
      <CompactButton
        variant="secondary"
        size="form"
        aria-label={closeName}
        onClick={onClose}
      >
        Dismiss
      </CompactButton>
    </Alert>
  );
}

export function GuestUnread({
  read,
  onFocusLost,
}: {
  readonly read: GuestRead;
  readonly onFocusLost: () => void;
}): React.JSX.Element {
  switch (read.kind) {
    case "running":
      return <p className="mt-4 text-ink-secondary">Loading the guest</p>;
    case "failed":
      return (
        <div className="mt-4">
          <DetailFailure
            reason="Nech could not read this guest."
            onRetry={() => {
              read.onRetry();
              onFocusLost();
            }}
          />
        </div>
      );
    case "done":
      return (
        <p className="mt-4 text-ink-secondary">
          The person who manages its channel sees more.
        </p>
      );
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export function GuestFacts({
  guest,
  nowMs,
}: {
  readonly guest: GuestRow;
  readonly nowMs: number;
}): React.JSX.Element {
  const { address, lastMessageAt } = guest;
  const inviter = nameInviter(guest);
  return (
    <>
      {address === null ? null : (
        <span className="inline-flex min-w-0 items-center gap-1 text-outside">
          <Globe aria-hidden="true" className="h-3 w-3 shrink-0" />
          <span className="[overflow-wrap:anywhere]">{address}</span>
        </span>
      )}
      {inviter === null ? null : (
        <span className="[overflow-wrap:anywhere]">invited by {inviter}</span>
      )}
      {lastMessageAt === null ? null : (
        <time dateTime={lastMessageAt} title={writeUtcTime(lastMessageAt)}>
          last message {formatLastContact(lastMessageAt, nowMs)}
        </time>
      )}
    </>
  );
}

function Fact({
  name,
  children,
}: {
  readonly name: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      <dt className="text-ink-muted">{name}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}

const FactList = ({ children }: { readonly children: React.ReactNode }) => (
  <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-y-2">{children}</dl>
);

export function GuestAccess({
  view,
  guest,
  contact,
}: {
  readonly view: WorkspaceShellView;
  readonly guest: GuestRow;
  readonly contact: ContactRow;
}): React.JSX.Element {
  const isOver = guest.state === "ended";
  const { endsAt, leftAt } = guest;
  return (
    <PaneSection title="Access">
      <FactList>
        <Fact name={guest.state === "in" ? "Let in to" : "Invited to"}>
          {guest.place ?? "not recorded"}
        </Fact>
        {isOver ? null : (
          <Fact name="Can">{describeRights(contact.scopes)}</Fact>
        )}
        {leftAt === null ? null : (
          <Fact name="Left">
            <time dateTime={leftAt}>{writeUtcTime(leftAt)}</time>
          </Fact>
        )}
        {contact.status === "revoked" ? null : (
          <Fact name={isOver ? "Ended" : "Ends"}>
            {endsAt === null ? (
              "No end date"
            ) : (
              <time dateTime={endsAt}>{writeUtcTime(endsAt)}</time>
            )}
          </Fact>
        )}
      </FactList>
      <p className="mt-3 text-ink-secondary">
        {describeReading(guest, contact)}
      </p>
      {needsManagerOfEachChannel(view, contact) ? (
        <p className="mt-2 text-ink-secondary">
          This guest is also in a channel that you do not manage. Only a person
          who manages each of its channels can make a new key.
        </p>
      ) : null}
    </PaneSection>
  );
}

export function GuestIdentity({
  guest,
  contact,
  mayCheck,
  isBusy,
  onCheck,
}: {
  readonly guest: GuestRow;
  readonly contact: ContactRow;
  readonly mayCheck: boolean;
  readonly isBusy: boolean;
  readonly onCheck: () => void;
}): React.JSX.Element {
  const { domain, domainStatus } = contact;
  const wasChecked = domainStatus === "verified" || domainStatus === "failed";
  return (
    <PaneSection
      title="Who it is"
      end={
        mayCheck ? (
          <CompactButton variant="ghost" disabled={isBusy} onClick={onCheck}>
            {wasChecked ? "Check again" : "Check the address"}
          </CompactButton>
        ) : null
      }
    >
      <FactList>
        <Fact name="Company">
          {domain === null ? "not known" : describeAddress(contact)}
        </Fact>
        <Fact name="Person">
          <span className="text-ink-muted">not recorded</span>
        </Fact>
        <Fact name="To mention it">@{guest.handle}</Fact>
      </FactList>
      {domain !== null && domainStatus === "failed" ? (
        <p className="mt-3 text-ink-secondary">
          The last check did not find the sign of this guest at its address.
        </p>
      ) : null}
    </PaneSection>
  );
}
