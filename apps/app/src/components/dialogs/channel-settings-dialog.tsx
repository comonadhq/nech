"use client";
import { ChannelGroupField } from "./channel-group-field";
import { invalidGroup } from "../../lib/channel-groups";

import type { WorkspaceShellChannelDto } from "@nech/contracts";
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
  Field,
  FieldLabel,
  Input,
  toast,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { Archive } from "lucide-react";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import { useOptionalWorkspaceId } from "../providers";

export function ChannelSettingsDialog({
  workspaceSlug,
  channel,
  open,
  onOpenChange,
  findFocus,
  onUpdated,
  onArchived,
}: {
  readonly workspaceSlug: string;
  readonly channel: WorkspaceShellChannelDto;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly findFocus: () => HTMLElement | null;
  readonly onUpdated: (nextSlug: string) => void;
  readonly onArchived: () => void;
}): React.JSX.Element {
  const expectedWorkspaceId = useOptionalWorkspaceId();
  const [name, setName] = React.useState(channel.name);
  const [slug, setSlug] = React.useState(channel.slug);
  const [group, setGroup] = React.useState(channel.groupPath ?? "");
  const [purpose, setPurpose] = React.useState(channel.purpose);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setName(channel.name);
    setSlug(channel.slug);
    setPurpose(channel.purpose);
    setGroup(channel.groupPath ?? "");
    setErrorMessage(null);
  }

  const saveMutation = useMutation<string, Error, void>({
    mutationFn: async () => {
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels`,
          {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              ...(expectedWorkspaceId !== undefined
                ? { [EXPECTED_WORKSPACE_ID_HEADER]: expectedWorkspaceId }
                : {}),
            },
            body: JSON.stringify({
              conversationId: channel.conversationId,
              name: name.trim(),
              purpose: purpose.trim(),
              ...(group.trim() !== (channel.groupPath ?? "")
                ? { groupPath: group.trim() || null }
                : {}),
              ...(channel.slug !== "general"
                ? { slug: slug.trim().toLowerCase() }
                : {}),
            }),
          },
        );
      } catch {
        throw new Error("Network error while updating channel.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to update channel."));
      }
      return isRecord(payload) && typeof payload.slug === "string"
        ? payload.slug
        : channel.slug;
    },
    onMutate: () => {
      setErrorMessage(null);
    },
    onSuccess: (nextSlug) => {
      onOpenChange(false);
      toast.success(`Channel #${nextSlug} updated`);
      onUpdated(nextSlug);
    },
    onError: (err) => {
      setErrorMessage(err.message);
    },
  });

  const archiveMutation = useMutation<void, Error, void>({
    mutationFn: async () => {
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels?conversationId=${encodeURIComponent(channel.conversationId)}`,
          {
            method: "DELETE",
            headers: {
              accept: "application/json",
              ...(expectedWorkspaceId !== undefined
                ? { [EXPECTED_WORKSPACE_ID_HEADER]: expectedWorkspaceId }
                : {}),
            },
          },
        );
      } catch {
        throw new Error("Network error while archiving channel.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to archive channel."));
      }
    },
    onMutate: () => {
      setErrorMessage(null);
    },
    onSuccess: () => {
      onOpenChange(false);
      toast.success(`Channel #${channel.slug} archived`);
      onArchived();
    },
    onError: (err) => {
      setErrorMessage(err.message);
    },
  });

  const saving = saveMutation.isPending;
  const archiving = archiveMutation.isPending;

  function handleSave(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (saving || archiving || invalidGroup(group)) return;
    saveMutation.mutate();
  }

  function handleArchive(): void {
    if (saving || archiving || channel.slug === "general") return;
    archiveMutation.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent
        className="max-h-[85vh] max-w-md overflow-y-auto"
        finalFocus={findFocus}
      >
        <DialogTitle>Channel settings for #{channel.slug}</DialogTitle>
        <DialogDescription>
          Update channel metadata or archive the channel to freeze writes while
          keeping history intact.
        </DialogDescription>

        {errorMessage !== null ? (
          <div className="mt-4">
            <Alert tone="danger">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        <form method="post" onSubmit={handleSave} className="mt-4 space-y-4">
          <Field name="edit-channel-name">
            <FieldLabel htmlFor="edit-channel-name">Channel name</FieldLabel>
            <Input
              id="edit-channel-name"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={saving || channel.archivedAt !== null}
            />
          </Field>

          {channel.slug !== "general" ? (
            <Field name="edit-channel-slug">
              <FieldLabel htmlFor="edit-channel-slug">Channel slug</FieldLabel>
              <Input
                id="edit-channel-slug"
                required
                maxLength={63}
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                disabled={saving || channel.archivedAt !== null}
              />
            </Field>
          ) : null}

          <ChannelGroupField
            value={group}
            onChange={setGroup}
            disabled={saving || channel.archivedAt !== null}
          />
          <Field name="edit-channel-purpose">
            <FieldLabel htmlFor="edit-channel-purpose">Purpose</FieldLabel>
            <Input
              id="edit-channel-purpose"
              maxLength={1000}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              disabled={saving || channel.archivedAt !== null}
            />
          </Field>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {channel.slug !== "general" && channel.archivedAt === null ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving || archiving}
                onClick={handleArchive}
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{archiving ? "Archiving..." : "Archive channel"}</span>
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <DialogClose>Close</DialogClose>
              {channel.archivedAt === null ? (
                <Button
                  type="submit"
                  variant="primary"
                  disabled={saving || invalidGroup(group)}
                >
                  {saving ? "Saving..." : "Save changes"}
                </Button>
              ) : null}
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
