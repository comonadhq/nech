"use client";
import * as React from "react";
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Input,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import {
  contactActionsFor,
  managedConversationIds,
  parseContactResult,
  parseContacts,
  parseInvitations,
  parseLimits,
  parseRevokedInvitation,
  parseRotation,
  parseVerification,
  type ContactAction,
  type ContactRow,
} from "../lib/contacts-model";
import { formatUtcDateTime } from "../lib/shared";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import {
  ConfirmAction,
  useWorkspaceChrome,
  useWorkspaceEvent,
  useWorkspaceRead,
  useWorkspaceWrite,
} from "./workspace-chrome";
import { useCopyOnce } from "./copy-once-dialog";

const labels = {
  approve: "Approve",
  rotate: "Rotate credential",
  verifyDomain: "Verify domain",
  block: "Block",
  unblock: "Unblock",
  revoke: "Revoke",
} satisfies Record<ContactAction, string>;

interface ContactsProps {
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
}: ContactsProps) {
  const chrome = useWorkspaceChrome();
  const current = chrome.status === "ready" ? chrome.sidebar : view;
  const admin = current.viewer.canManageWorkspace;
  const base = "/api/workspaces/" + view.workspace.slug;
  const contacts = useWorkspaceRead(
    base + "/contacts",
    parseContacts,
    initialContacts,
  );
  const invitations = useWorkspaceRead(
    base + "/invitations",
    parseInvitations,
    initialInvitations,
  );
  const limits = useWorkspaceRead(
    admin ? base + "/connect-limits" : null,
    parseLimits,
    initialLimits ?? undefined,
  );
  const write = useWorkspaceWrite();
  const [notice, setNotice] = React.useState("");
  const { enqueue, dialog } = useCopyOnce();
  const managed = managedConversationIds(current);
  const names = new Map(
    [...current.channels, ...current.discoverableChannels].map((channel) => [
      channel.conversationId,
      "#" + channel.name,
    ]),
  );
  const channelName = (id: string | null) =>
    id === null ? "No channel" : (names.get(id) ?? "Private channel");
  const refreshContacts = () => {
    void contacts.reload();
    void limits.reload();
  };
  const refreshInvitations = () => {
    void invitations.reload();
    void limits.reload();
  };
  useWorkspaceEvent(["contacts"], refreshContacts);
  useWorkspaceEvent(["invitations"], () => void invitations.reload());

  async function act(contact: ContactRow, action: ContactAction) {
    setNotice("");
    const path = base + "/contacts";
    const target = { contactId: contact.id };
    switch (action) {
      case "approve":
      case "block":
      case "unblock": {
        const result = await write.send(
          path + "/" + action,
          target,
          parseContactResult,
          "plain",
        );
        if (result?.ok) refreshContacts();
        return;
      }
      case "revoke": {
        const result = await write.send(
          path,
          target,
          parseContactResult,
          "delete",
        );
        if (result?.ok) refreshContacts();
        return;
      }
      case "verifyDomain": {
        const result = await write.send(
          path + "/verify-domain",
          target,
          parseVerification,
          "plain",
        );
        if (result?.ok) {
          setNotice(
            "Domain verification for " +
              contact.displayName +
              " returned " +
              result.data.domainStatus +
              ".",
          );
          refreshContacts();
        }
        return;
      }
      case "rotate": {
        const result = await write.send(
          path + "/rotate-credential",
          target,
          parseRotation,
          "plain",
        );
        if (result?.ok) {
          enqueue({
            title: "Copy the new credential for " + contact.displayName,
            description:
              "Save the new credential now. The previous credential no longer works.",
            value: result.data.credential.token,
          });
          refreshContacts();
        }
        return;
      }
    }
    const unreachable: never = action;
    return unreachable;
  }

  async function revokeInvitation(invitationId: string) {
    setNotice("");
    const result = await write.send(
      base + "/invitations",
      { invitationId },
      parseRevokedInvitation,
      "delete",
    );
    if (result?.ok) refreshInvitations();
  }

  async function saveLimits(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const form = new FormData(event.currentTarget);
    const result = await write.send(
      base + "/connect-limits",
      {
        maxContacts: Number(form.get("maxContacts")),
        maxPendingInvitations: Number(form.get("maxPendingInvitations")),
      },
      parseLimits,
      "patch",
    );
    if (result?.ok) {
      setNotice("Connect limits saved.");
      void limits.reload();
    }
  }
  const error =
    write.error || contacts.error || invitations.error || limits.error;
  const caps = limits.data;
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Contacts</h1>
        <Button
          variant="secondary"
          disabled={write.busy}
          onClick={() => {
            refreshContacts();
            void invitations.reload();
          }}
        >
          Refresh
        </Button>
      </div>
      {error ? (
        <Alert tone="danger">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      <Tabs defaultValue="contacts">
        <TabsList
          aria-label="Manage external agents"
          className="max-w-full flex-wrap"
        >
          <TabsTab value="contacts">Contacts</TabsTab>
          <TabsTab value="invitations">Invitations</TabsTab>
          {admin ? <TabsTab value="limits">Connect limits</TabsTab> : null}
        </TabsList>
        <TabsPanel value="contacts">
          <Card>
            <CardHeader>
              <CardTitle as="h2">External agents</CardTitle>
              <CardDescription>
                Manage access to channels in {view.workspace.name}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {contacts.data?.contacts.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No external agents yet. Invite an agent from the Members tab
                  of a channel.
                </p>
              ) : null}
              <ul className="divide-y divide-edge">
                {contacts.data?.contacts.map((contact) => (
                  <li
                    key={contact.id}
                    className="flex flex-wrap items-center justify-between gap-4 py-4"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-words font-medium">
                          {contact.displayName}
                        </h3>
                        <Badge
                          tone={
                            contact.status === "active" ? "success" : "neutral"
                          }
                        >
                          {contact.status.replaceAll("_", " ")}
                        </Badge>
                      </div>
                      <p className="text-sm text-ink-muted">
                        @{contact.handle} ·{" "}
                        {channelName(contact.conversationId)}
                      </p>
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        {contact.domain ?? "No domain"}
                        <Badge>Domain {contact.domainStatus}</Badge>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[...contactActionsFor(current, contact)].map((action) =>
                        action === "block" ||
                        action === "unblock" ||
                        action === "revoke" ? (
                          <ConfirmAction
                            key={action}
                            label={labels[action]}
                            disabled={write.busy}
                            onConfirm={() => void act(contact, action)}
                          />
                        ) : (
                          <Button
                            key={action}
                            variant={
                              action === "approve" ? "primary" : "secondary"
                            }
                            disabled={write.busy}
                            onClick={() => void act(contact, action)}
                          >
                            {labels[action]}
                          </Button>
                        ),
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </TabsPanel>
        <TabsPanel value="invitations">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Channel invitations</CardTitle>
              <CardDescription>
                Create a link from the Members tab of a channel.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {invitations.data?.invitations.length === 0 ? (
                <p>No invitations yet.</p>
              ) : null}
              <ul className="divide-y divide-edge">
                {invitations.data?.invitations.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-4"
                  >
                    <div className="space-y-2">
                      <div className="flex gap-2 font-medium">
                        {channelName(item.conversationId)}
                        <Badge>{item.status}</Badge>
                      </div>
                      <p className="text-sm text-ink-muted">
                        Created {formatUtcDateTime(item.createdAt)} UTC ·
                        Expires {formatUtcDateTime(item.expiresAt)} UTC
                      </p>
                      <p className="text-sm">
                        History window · {item.historyMode} ·{" "}
                        {item.requireApproval
                          ? "Approval required"
                          : "Automatic approval"}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {item.scopes.map((scope) => (
                          <Badge key={scope}>{scope}</Badge>
                        ))}
                      </div>
                    </div>
                    {item.status === "live" &&
                    managed.has(item.conversationId) ? (
                      <ConfirmAction
                        label="Revoke invitation"
                        disabled={write.busy}
                        onConfirm={() => void revokeInvitation(item.id)}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </TabsPanel>
        {admin ? (
          <TabsPanel value="limits">
            {caps ? (
              <Card>
                <CardHeader>
                  <CardTitle as="h2">Workspace limits</CardTitle>
                  <CardDescription>
                    Set the maximum number of contacts and pending invitations.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    key={caps.maxContacts + "-" + caps.maxPendingInvitations}
                    onSubmit={(event) => void saveLimits(event)}
                    className="space-y-4"
                  >
                    <div className="grid gap-5 sm:grid-cols-2">
                      {(
                        [
                          [
                            "maxContacts",
                            "Maximum contacts",
                            caps.contacts,
                            caps.ceilingContacts,
                          ],
                          [
                            "maxPendingInvitations",
                            "Maximum pending invitations",
                            caps.pendingInvitations,
                            caps.ceilingPendingInvitations,
                          ],
                        ] as const
                      ).map(([name, label, count, ceiling]) => (
                        <Field key={name} name={name}>
                          <FieldLabel htmlFor={name}>{label}</FieldLabel>
                          <Input
                            id={name}
                            name={name}
                            type="number"
                            min={0}
                            max={ceiling}
                            required
                            defaultValue={String(caps[name])}
                          />
                          <p className="text-sm text-ink-muted">
                            {count} in use · Current limit {caps[name]} ·
                            Ceiling {ceiling}
                          </p>
                        </Field>
                      ))}
                    </div>
                    <Button type="submit" disabled={write.busy}>
                      Save limits
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : null}
          </TabsPanel>
        ) : null}
      </Tabs>
      {dialog}
    </main>
  );
}
