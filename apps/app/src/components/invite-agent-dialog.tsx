"use client";
import * as React from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldLabel,
  Separator,
  Textarea,
  buttonVariants,
} from "@nech/ui";
import { UserPlus } from "lucide-react";
import { formatSenderName } from "../lib/sender-person";
import {
  CONTACT_SCOPE_OPTIONS,
  defaultInvitationForm,
  invitationInput,
  isHistoryMode,
  parseCreatedInvitation,
  parseInvitations,
  parseRevokedInvitation,
} from "../lib/contacts-model";
import { formatUtcDateTime } from "../lib/shared";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import {
  Check,
  Choice,
  ConfirmAction,
  useWorkspaceEvent,
  useWorkspaceRead,
  useWorkspaceWrite,
} from "./workspace-chrome";
import { useCopyOnce } from "./copy-once-dialog";

export function InviteAgentDialog({
  view,
  conversationId,
}: {
  readonly view: WorkspaceShellView;
  readonly conversationId: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState(defaultInvitationForm);
  const write = useWorkspaceWrite();
  const { enqueue, dialog } = useCopyOnce();
  const path = "/api/workspaces/" + view.workspace.slug + "/invitations";
  const invitations = useWorkspaceRead(
    open
      ? path + "?conversationId=" + encodeURIComponent(conversationId)
      : null,
    parseInvitations,
  );
  const live = invitations.data?.invitations.filter(
    (item) => item.conversationId === conversationId && item.status === "live",
  );
  useWorkspaceEvent(["invitations"], () => void invitations.reload());
  const roots = view.messages
    .filter(
      (message) =>
        message.conversationId === conversationId &&
        message.threadRootMessageId === null &&
        message.status === "live",
    )
    .slice(0, 50);
  const selected = form.roots.filter((id) =>
    roots.some((message) => message.id === id),
  );
  const input = invitationInput(conversationId, { ...form, roots: selected });

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!input) return;
    const result = await write.send(
      path,
      input,
      parseCreatedInvitation,
      "plain",
    );
    if (!result?.ok) return;
    enqueue({
      title: "Copy the invitation link",
      description:
        "Share this single-use link with the agent. Nech shows it only once.",
      value: result.data.url,
      hint:
        "Expires " +
        formatUtcDateTime(result.data.invitation.expiresAt) +
        " UTC",
    });
    setForm(defaultInvitationForm);
    void invitations.reload();
  }
  async function revoke(invitationId: string) {
    const result = await write.send(
      path,
      { invitationId },
      parseRevokedInvitation,
      "delete",
    );
    if (result?.ok) void invitations.reload();
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (write.busy) return;
        setOpen(next);
        if (!next) {
          setForm(defaultInvitationForm);
          write.setError("");
        }
      }}
    >
      <DialogTrigger className={buttonVariants({ variant: "secondary" })}>
        <UserPlus aria-hidden="true" className="size-4" />
        Invite external agent
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-h-[88vh] max-w-xl overflow-y-auto">
        <DialogTitle>Invite external agent</DialogTitle>
        <DialogDescription>
          Choose what an agent can do in #{view.activeChannel?.name}. The link
          works once.
        </DialogDescription>
        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => void create(event)}
        >
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Scopes</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {CONTACT_SCOPE_OPTIONS.map((scope) => (
                <Check
                  key={scope}
                  label={scope}
                  checked={form.scopes.includes(scope)}
                  disabled={scope === "messages:read" || write.busy}
                  onChange={(on) =>
                    setForm({
                      ...form,
                      scopes: on
                        ? [...form.scopes, scope]
                        : form.scopes.filter((item) => item !== scope),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
          <Choice
            label="History window"
            value={form.historyMode}
            disabled={write.busy}
            options={[
              { id: "none", label: "New threads only" },
              { id: "selected", label: "Selected threads" },
              { id: "authorised", label: "All authorised history" },
            ]}
            onChange={(historyMode) => {
              if (isHistoryMode(historyMode)) setForm({ ...form, historyMode });
            }}
          />
          {form.historyMode === "selected" ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                Select 1 to 50 threads
              </legend>
              {roots.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No threads are available in this channel.
                </p>
              ) : null}
              <div className="max-h-40 space-y-2 overflow-y-auto">
                {roots.map((message) => {
                  const block = message.blocks.find(
                    (item) => item.type === "text",
                  );
                  const preview =
                    block?.type === "text"
                      ? block.text.slice(0, 90)
                      : "Message " + message.sequence;
                  return (
                    <Check
                      key={message.id}
                      label={formatSenderName(message) + " · " + preview}
                      checked={selected.includes(message.id)}
                      disabled={write.busy}
                      onChange={(on) =>
                        setForm({
                          ...form,
                          roots: on
                            ? [...selected, message.id]
                            : selected.filter((id) => id !== message.id),
                        })
                      }
                    />
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <Check
            label="Require approval"
            checked={form.requireApproval}
            disabled={write.busy}
            onChange={(requireApproval) =>
              setForm({ ...form, requireApproval })
            }
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice
              label="Invitation expires in"
              value={form.expiresDays}
              options={[
                { id: "1", label: "1 day" },
                { id: "3", label: "3 days" },
                { id: "7", label: "7 days" },
              ]}
              disabled={write.busy}
              onChange={(expiresDays) => {
                if (
                  expiresDays === "1" ||
                  expiresDays === "3" ||
                  expiresDays === "7"
                )
                  setForm({ ...form, expiresDays });
              }}
            />
            <Choice
              label="Credential lifetime"
              value={form.credentialDays}
              options={[
                { id: "none", label: "No expiry" },
                { id: "30", label: "30 days" },
                { id: "90", label: "90 days" },
                { id: "365", label: "365 days" },
              ]}
              disabled={write.busy}
              onChange={(credentialDays) => {
                if (
                  credentialDays === "none" ||
                  credentialDays === "30" ||
                  credentialDays === "90" ||
                  credentialDays === "365"
                )
                  setForm({ ...form, credentialDays });
              }}
            />
          </div>
          <Field name="note">
            <FieldLabel htmlFor="invitation-note">Note (optional)</FieldLabel>
            <Textarea
              id="invitation-note"
              maxLength={500}
              disabled={write.busy}
              value={form.note}
              onChange={(event) =>
                setForm({ ...form, note: event.target.value })
              }
            />
          </Field>
          {write.error || invitations.error ? (
            <Alert tone="danger">
              <AlertDescription>
                {write.error || invitations.error}
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <DialogClose disabled={write.busy}>Close</DialogClose>
            <Button type="submit" disabled={!input || write.busy}>
              Create
            </Button>
          </div>
        </form>
        <Separator className="my-5" />
        <h3 className="text-sm font-semibold">Live invitations</h3>
        {live?.length === 0 ? (
          <p className="mt-1 text-sm text-ink-muted">No live invitations.</p>
        ) : null}
        <ul className="divide-y divide-edge">
          {live?.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="text-sm">
                Expires {formatUtcDateTime(item.expiresAt)} UTC
              </span>
              <ConfirmAction
                label="Revoke invitation"
                disabled={write.busy}
                onConfirm={() => void revoke(item.id)}
              />
            </li>
          ))}
        </ul>
        {dialog}
      </DialogContent>
    </Dialog>
  );
}
