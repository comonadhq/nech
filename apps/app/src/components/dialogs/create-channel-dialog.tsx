"use client";
import { ChannelGroupField } from "./channel-group-field";
import { invalidGroup } from "../../lib/channel-groups";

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
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

function slugifyChannel(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export interface CreateChannelDialogProps {
  readonly view: WorkspaceShellView;
  readonly onCreated: (channelSlug: string) => void;
}

export function CreateChannelDialog(
  props: CreateChannelDialogProps,
): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  return (
    <OpenCreateChannelDialog
      {...props}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <DialogTrigger
          aria-label="Create channel"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </DialogTrigger>
      }
    />
  );
}

export function OpenCreateChannelDialog({
  view,
  onCreated,
  open,
  onOpenChange,
  trigger,
  findFocus,
}: CreateChannelDialogProps & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger?: React.ReactNode;
  readonly findFocus?: () => HTMLElement | null;
}): React.JSX.Element {
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [group, setGroup] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  const [kind, setKind] = React.useState<"public_channel" | "private_channel">(
    "public_channel",
  );
  const [initialInstructions, setInitialInstructions] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const createMutation = useMutation<string, Error, void>({
    mutationFn: async () => {
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/channels`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: view.workspace.id,
            },
            body: JSON.stringify({
              slug: slug.trim().toLowerCase(),
              name: name.trim(),
              purpose: purpose.trim(),
              ...(group.trim() ? { groupPath: group.trim() } : {}),
              kind,
              ...(view.viewer.canManageWorkspace &&
              initialInstructions.trim() !== ""
                ? { initialInstructions }
                : {}),
            }),
          },
        );
      } catch {
        throw new Error("Network error while creating channel.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to create channel."));
      }
      return isRecord(payload) && typeof payload.slug === "string"
        ? payload.slug
        : slug.trim().toLowerCase();
    },
    onMutate: () => {
      setErrorMessage(null);
    },
    onSuccess: (createdSlug) => {
      onOpenChange(false);
      setName("");
      setSlug("");
      setSlugEdited(false);
      setPurpose("");
      setGroup("");
      setKind("public_channel");
      setInitialInstructions("");
      toast.success(`Channel #${createdSlug} created`);
      onCreated(createdSlug);
    },
    onError: (err) => {
      setErrorMessage(err.message);
    },
  });

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (createMutation.isPending || invalidGroup(group)) return;
    createMutation.mutate();
  }

  const submitting = createMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger}
      <DialogBackdrop />
      <DialogContent
        {...(findFocus === undefined ? {} : { finalFocus: findFocus })}
        className="max-h-[85vh] max-w-md overflow-y-auto"
      >
        <DialogTitle>Create channel</DialogTitle>
        <DialogDescription>
          Create a public channel any internal member can join, or a private
          channel visible only to invited members.
        </DialogDescription>

        {errorMessage !== null ? (
          <div className="mt-4">
            <Alert tone="danger">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        <form method="post" onSubmit={handleSubmit} className="mt-4 space-y-4">
          <Field name="new-channel-name">
            <FieldLabel htmlFor="new-channel-name">Channel name</FieldLabel>
            <Input
              id="new-channel-name"
              required
              maxLength={120}
              placeholder="Release Operations"
              value={name}
              onChange={(e) => {
                const nextVal = e.target.value;
                setName(nextVal);
                if (!slugEdited) {
                  setSlug(slugifyChannel(nextVal));
                }
              }}
              disabled={submitting}
            />
          </Field>

          <Field name="new-channel-slug">
            <FieldLabel htmlFor="new-channel-slug">Channel slug</FieldLabel>
            <Input
              id="new-channel-slug"
              required
              maxLength={63}
              placeholder="release-operations"
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value);
              }}
              disabled={submitting}
            />
          </Field>

          <div>
            <Select
              value={kind}
              onValueChange={(nextValue) => {
                if (
                  nextValue === "public_channel" ||
                  nextValue === "private_channel"
                ) {
                  setKind(nextValue);
                }
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Visibility
              </SelectLabel>
              <SelectTrigger disabled={submitting}>
                <SelectValue placeholder="Choose visibility" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  <SelectItem value="public_channel">Public channel</SelectItem>
                  <SelectItem value="private_channel">
                    Private channel
                  </SelectItem>
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <ChannelGroupField
            value={group}
            onChange={setGroup}
            disabled={submitting}
          />
          <Field name="new-channel-purpose">
            <FieldLabel htmlFor="new-channel-purpose">
              Purpose (optional)
            </FieldLabel>
            <Input
              id="new-channel-purpose"
              maxLength={1000}
              placeholder="Coordinate releases and incident handoffs"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              disabled={submitting}
            />
          </Field>

          {view.viewer.canManageWorkspace ? (
            <Field name="new-channel-instructions">
              <FieldLabel htmlFor="new-channel-instructions">
                Initial instructions (optional)
              </FieldLabel>
              <Textarea
                id="new-channel-instructions"
                rows={3}
                placeholder="Shared guidelines for humans and agents in this channel..."
                value={initialInstructions}
                onChange={(e) => setInitialInstructions(e.target.value)}
                disabled={submitting}
              />
            </Field>
          ) : null}

          <div className="flex justify-end gap-2">
            <DialogClose>Cancel</DialogClose>
            <Button
              type="submit"
              variant="primary"
              disabled={
                submitting ||
                invalidGroup(group) ||
                name.trim() === "" ||
                slug.trim() === ""
              }
            >
              {submitting ? "Creating..." : "Create channel"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
