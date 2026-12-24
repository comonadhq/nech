"use client";

import type {
  GetConnectLimitsResponseDto,
  ListContactsResponseDto,
  ListInvitationsResponseDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import type * as React from "react";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { ConnectLimitsTabPanel } from "./connect-limits-tab-panel";
import { ContactsTabPanel } from "./contacts-tab-panel";
import { InvitationsTabPanel } from "./invitations-tab-panel";
import { ShareDialog } from "./share-dialog";
import { countActiveExternalAccess } from "./external-access";
import { useContactsData } from "./use-contacts-data";
import { useExternalExpiryClock } from "./use-external-expiry-clock";

export interface ContactsProps {
  readonly view: WorkspaceShellView;
  readonly initialContacts: ListContactsResponseDto;
  readonly initialInvitations: ListInvitationsResponseDto;
  readonly initialLimits: GetConnectLimitsResponseDto | null;
}

export function ContactsClient({
  view,
  initialContacts,
  initialInvitations,
  initialLimits,
}: ContactsProps): React.JSX.Element {
  const state = useContactsData(
    view,
    initialContacts,
    initialInvitations,
    initialLimits,
  );

  const managedChannels = state.current.channels
    .filter(
      (channel) =>
        channel.archivedAt === null &&
        state.managed.has(channel.conversationId),
    )
    .map((channel) => ({
      conversationId: channel.conversationId,
      name: channel.name,
    }));
  const contactRows = state.contacts?.contacts ?? [];
  const invitationRows = state.invitations?.invitations ?? [];
  const nowMs = useExternalExpiryClock({
    contacts: contactRows,
    invitations: invitationRows,
  });
  const externalCounts = countActiveExternalAccess({
    contacts: contactRows,
    invitations: invitationRows,
    nowMs,
  });

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Contacts</h1>
          {externalCounts.activeContacts > 0 ? (
            <Badge tone="warning" data-testid="contacts-active-external-count">
              {externalCounts.activeContacts === 1
                ? "1 guest"
                : `${externalCounts.activeContacts} guests`}
            </Badge>
          ) : null}
          {externalCounts.liveLinks > 0 ? (
            <Badge tone="accent" data-testid="contacts-live-links-count">
              {externalCounts.liveLinks} live{" "}
              {externalCounts.liveLinks === 1 ? "link" : "links"}
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {managedChannels.length > 0 ? (
            <ShareDialog
              workspaceSlug={view.workspace.slug}
              channels={managedChannels}
              triggerLabel="Invite somebody"
              activeExternalCount={externalCounts.activeContacts}
              onChanged={() => void state.refreshAll()}
            />
          ) : null}
          <Button
            variant="secondary"
            disabled={state.busy}
            onClick={state.refreshAll}
          >
            Refresh
          </Button>
        </div>
      </div>
      {state.error ? (
        <Alert tone="danger">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : state.notice ? (
        <Alert>
          <AlertDescription>{state.notice}</AlertDescription>
        </Alert>
      ) : null}
      <Tabs defaultValue="contacts">
        <TabsList aria-label="Manage guests" className="max-w-full flex-wrap">
          <TabsTab value="contacts">Contacts</TabsTab>
          <TabsTab value="invitations">Invitations</TabsTab>
          {state.admin ? (
            <TabsTab value="limits">Connect limits</TabsTab>
          ) : null}
        </TabsList>
        <TabsPanel value="contacts">
          <ContactsTabPanel
            workspaceName={view.workspace.name}
            current={state.current}
            contacts={state.contacts}
            busy={state.busy}
            channelName={state.channelName}
            onAct={state.act}
          />
        </TabsPanel>
        <TabsPanel value="invitations">
          <InvitationsTabPanel
            invitations={state.invitations}
            managed={state.managed}
            busy={state.busy}
            channelName={state.channelName}
            onRevoke={state.revokeInvitation}
          />
        </TabsPanel>
        {state.admin ? (
          <TabsPanel value="limits">
            <ConnectLimitsTabPanel
              limits={state.limits}
              busy={state.busy}
              onSave={state.saveLimits}
            />
          </TabsPanel>
        ) : null}
      </Tabs>
      {state.dialog}
    </main>
  );
}
