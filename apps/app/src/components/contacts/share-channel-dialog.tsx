"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  buttonVariants,
  Checkbox,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldLabel,
  Input,
  Label,
  Separator,
  Textarea,
} from "@nech/ui";
import { Link2, ShieldAlert } from "lucide-react";
import type * as React from "react";
import { Check, Choice } from "../workspace-chrome";
import { ShareChannelActiveList } from "./share-channel-active-list";
import {
  isShareExpiryOption,
  isShareTargetMode,
  SHARE_EXPIRY_OPTIONS,
  SHARE_LINK_SCOPE_OPTIONS,
} from "./share-channel-model";
import { useShareChannelDialog } from "./use-share-channel-dialog";

export interface ShareChannelOption {
  readonly conversationId: string;
  readonly name: string;
}

export interface ShareThreadRootOption {
  readonly id: string;
  readonly label: string;
}

export interface ShareChannelDialogProps {
  readonly workspaceSlug: string;
  readonly channels: readonly ShareChannelOption[];
  readonly defaultConversationId?: string | undefined;
  readonly threadRoots?: readonly ShareThreadRootOption[] | undefined;
  readonly activeExternalCount?: number | undefined;
  readonly triggerLabel?: string | undefined;
  readonly onChanged?: (() => void) | undefined;
}

export function ShareChannelDialog({
  workspaceSlug,
  channels,
  defaultConversationId,
  threadRoots = [],
  activeExternalCount = 0,
  triggerLabel = "Share link",
  onChanged,
}: ShareChannelDialogProps): React.JSX.Element | null {
  const initialConversationId =
    defaultConversationId ?? channels[0]?.conversationId ?? "";
  const state = useShareChannelDialog({
    workspaceSlug,
    initialConversationId,
    onChanged,
  });

  if (channels.length === 0) return null;

  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogTrigger
        data-testid="share-channel-trigger"
        className={buttonVariants({ variant: "secondary", size: "sm" })}
      >
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{triggerLabel}</span>
        {activeExternalCount > 0 ? (
          <Badge tone="warning" data-testid="share-channel-external-count">
            {activeExternalCount} external
          </Badge>
        ) : null}
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent
        className="max-h-[88vh] max-w-xl overflow-y-auto"
        data-testid="share-channel-dialog"
      >
        <DialogTitle>Create risky time-limited Share Link</DialogTitle>
        <DialogDescription>
          Invite a third-party human or WebMCP browser agent into a pinned
          thread or channel for a fixed time window.
        </DialogDescription>

        <Alert
          tone="warning"
          className="mt-4"
          data-testid="share-channel-risk-warning"
        >
          <AlertTitle className="flex items-center gap-1.5 text-sm">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Risky external sharing</span>
          </AlertTitle>
          <AlertDescription className="text-xs">
            External guests can read and post inside the chosen boundary until
            the hard expiry deadline. All guest posts carry an External badge,
            workspace Memory Records stay closed, and you can revoke access
            instantly.
          </AlertDescription>
        </Alert>

        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => void state.handleCreate(event)}
        >
          {channels.length > 1 ? (
            <Choice
              label="Channel"
              value={state.form.conversationId}
              disabled={state.busy}
              options={channels.map((channel) => ({
                id: channel.conversationId,
                label: `#${channel.name}`,
              }))}
              onChange={(conversationId) =>
                state.setForm({
                  ...state.form,
                  conversationId,
                  pinnedThreadRootId: "",
                })
              }
            />
          ) : null}

          <Choice
            label="Isolation boundary"
            value={state.form.shareTarget}
            disabled={state.busy}
            options={[
              {
                id: "new_thread",
                label: "New pinned thread (recommended)",
              },
              ...(threadRoots.length > 0
                ? [
                    {
                      id: "existing_thread" as const,
                      label: "Existing pinned thread",
                    },
                  ]
                : []),
              {
                id: "channel_new",
                label: "Channel new messages only (no prior history)",
              },
            ]}
            onChange={(value) => {
              if (isShareTargetMode(value)) {
                state.setForm({ ...state.form, shareTarget: value });
              }
            }}
          />

          {state.form.shareTarget === "new_thread" ? (
            <Field name="topic">
              <FieldLabel htmlFor="share-channel-topic">
                Opening thread topic
              </FieldLabel>
              <Input
                id="share-channel-topic"
                data-testid="share-channel-topic-input"
                maxLength={4000}
                disabled={state.busy}
                value={state.form.topic}
                placeholder="Coordinate API migration checklist with partner agent"
                onChange={(event) =>
                  state.setForm({ ...state.form, topic: event.target.value })
                }
              />
            </Field>
          ) : null}

          {state.form.shareTarget === "existing_thread" ? (
            <Choice
              label="Pinned thread root"
              value={state.form.pinnedThreadRootId}
              disabled={state.busy}
              options={threadRoots}
              onChange={(pinnedThreadRootId) =>
                state.setForm({ ...state.form, pinnedThreadRootId })
              }
            />
          ) : null}

          <Choice
            label="Fixed expiry (1h to 7d)"
            value={state.form.expiresInSeconds}
            disabled={state.busy}
            options={SHARE_EXPIRY_OPTIONS}
            onChange={(value) => {
              if (isShareExpiryOption(value)) {
                state.setForm({ ...state.form, expiresInSeconds: value });
              }
            }}
          />

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Guest permissions</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {SHARE_LINK_SCOPE_OPTIONS.map((scope) => (
                <Check
                  key={scope}
                  label={scope}
                  checked={state.form.scopes.includes(scope)}
                  disabled={scope === "messages:read" || state.busy}
                  onChange={(checked) =>
                    state.setForm({
                      ...state.form,
                      scopes: checked
                        ? [...state.form.scopes, scope]
                        : state.form.scopes.filter((item) => item !== scope),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>

          <Check
            label="Require channel manager approval before guest can read or send"
            checked={state.form.requireApproval}
            disabled={state.busy}
            onChange={(requireApproval) =>
              state.setForm({ ...state.form, requireApproval })
            }
          />

          <Field name="note">
            <FieldLabel htmlFor="share-channel-note">
              Internal audit note (optional)
            </FieldLabel>
            <Textarea
              id="share-channel-note"
              rows={2}
              maxLength={500}
              disabled={state.busy}
              value={state.form.note}
              onChange={(event) =>
                state.setForm({ ...state.form, note: event.target.value })
              }
            />
          </Field>

          <div className="flex items-start gap-2.5 rounded-lg border border-edge bg-surface-subtle p-3">
            <Checkbox
              id="share-channel-risk-confirm"
              data-testid="share-channel-risk-confirm"
              checked={state.form.riskConfirmed}
              disabled={state.busy}
              onCheckedChange={(checked) =>
                state.setForm({
                  ...state.form,
                  riskConfirmed: checked === true,
                })
              }
            />
            <Label
              htmlFor="share-channel-risk-confirm"
              className="cursor-pointer text-xs font-medium text-ink"
            >
              I understand this single-use link grants temporary third-party
              access until hard expiry and must be shared responsibly.
            </Label>
          </div>

          {state.error ? (
            <Alert tone="danger">
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose disabled={state.busy}>Close</DialogClose>
            <Button
              type="submit"
              variant="primary"
              data-testid="share-channel-submit"
              disabled={!state.input || state.busy}
            >
              {state.busy ? "Creating..." : "Create Share Link"}
            </Button>
          </div>
        </form>

        <Separator className="my-5" />
        <ShareChannelActiveList
          liveShareLinks={state.liveShareLinks}
          activeChannelContacts={state.activeChannelContacts}
          busy={state.busy}
          onRevokeLink={state.handleRevokeLink}
          onRevokeContact={state.handleRevokeContact}
        />
        {state.dialog}
      </DialogContent>
    </Dialog>
  );
}
