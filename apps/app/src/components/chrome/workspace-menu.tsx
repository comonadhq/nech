"use client";

import {
  describeWorkspaceNamingRejection,
  formatWorkspaceUrl,
  MAX_WORKSPACE_NAME_CODE_POINTS,
  parseWorkspaceNaming,
} from "@nech/contracts";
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
  FieldDescription,
  FieldLabel,
  Input,
  toast,
} from "@nech/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { CreateWorkspaceForm } from "../create-workspace-form";
import { WorkspaceInvitesDialog } from "../dialogs/workspace-invites-dialog";
import { WorkspaceMenuItems } from "./workspace-menu-items";
import { usePageRefresh } from "./page-refresh";

export interface WorkspaceMenuProps {
  readonly view: WorkspaceShellView;
  readonly variant: "header" | "rail";
  readonly onNavigate?: (() => void) | undefined;
}

export function WorkspaceMenu({
  view,
  variant,
  onNavigate,
}: WorkspaceMenuProps): React.JSX.Element {
  const refreshPage = usePageRefresh();
  const queryClient = useQueryClient();
  const isOwner = view.viewer.role === "owner";
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [inviteOpen, setInviteOpen] = React.useState(false);

  const [name, setName] = React.useState(view.workspace.name);
  const [slug, setSlug] = React.useState(view.workspace.slug);
  const [renameError, setRenameError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!renameOpen) return;
    setName(view.workspace.name);
    setSlug(view.workspace.slug);
    setRenameError(null);
  }, [renameOpen, view.workspace.id, view.workspace.name, view.workspace.slug]);

  const trimmedName = name.trim();
  const normalizedSlug = slug.trim().toLowerCase();
  const nameChanged = trimmedName !== view.workspace.name;
  const slugChanged = normalizedSlug !== view.workspace.slug;

  const renameValidationError = React.useMemo(() => {
    if (!nameChanged && !slugChanged) return null;
    const checked = parseWorkspaceNaming({
      ...(nameChanged ? { name } : {}),
      ...(slugChanged ? { slug } : {}),
    });
    return checked.ok
      ? null
      : describeWorkspaceNamingRejection(checked.rejection);
  }, [name, slug, nameChanged, slugChanged]);

  const renameMutation = useMutation<
    {
      readonly workspaceId: string;
      readonly workspaceSlug: string;
      readonly workspaceName: string;
      readonly unchanged: boolean;
    },
    Error,
    void
  >({
    mutationFn: async () => {
      const payloadBody: { slug?: string; name?: string } = {};
      if (nameChanged) payloadBody.name = trimmedName;
      if (slugChanged) payloadBody.slug = normalizedSlug;
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(view.workspace.slug)}`,
          {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: view.workspace.id,
            },
            body: JSON.stringify(payloadBody),
          },
        );
      } catch {
        throw new Error("Network error while renaming workspace.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to rename workspace."));
      }
      if (
        !isRecord(payload) ||
        payload.workspaceId !== view.workspace.id ||
        typeof payload.workspaceSlug !== "string" ||
        typeof payload.workspaceName !== "string" ||
        typeof payload.unchanged !== "boolean"
      ) {
        throw new Error("Received an invalid workspace rename receipt.");
      }
      return {
        workspaceId: payload.workspaceId,
        workspaceSlug: payload.workspaceSlug,
        workspaceName: payload.workspaceName,
        unchanged: payload.unchanged,
      };
    },
    onMutate: () => {
      setRenameError(null);
    },
    onSuccess: async (receipt) => {
      setRenameOpen(false);
      if (receipt.workspaceSlug !== view.workspace.slug) return onNavigate?.();
      toast.success(`Workspace updated to ${receipt.workspaceName}`);
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", view.workspace.id],
      });
      refreshPage();
    },
    onError: (err) => {
      setRenameError(err.message);
    },
  });

  function handleRenameSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (renameMutation.isPending) return;
    if (!nameChanged && !slugChanged) {
      setRenameOpen(false);
      return;
    }
    if (renameValidationError !== null) {
      setRenameError(renameValidationError);
      return;
    }
    renameMutation.mutate();
  }

  const workspaceUrl = formatWorkspaceUrl(view.workspace.slug);
  const previewSlug =
    normalizedSlug === "" ? view.workspace.slug : normalizedSlug;

  return (
    <>
      <WorkspaceMenuItems
        {...{
          view,
          variant,
          onNavigate,
          setInviteOpen,
          setDetailsOpen,
          setRenameOpen,
          setCreateOpen,
        }}
      />

      {isOwner ? (
        <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
          <DialogBackdrop />
          <DialogContent
            className="max-w-md"
            data-testid="rename-workspace-dialog"
          >
            <DialogTitle>Rename workspace</DialogTitle>
            <DialogDescription>
              Update your workspace name or URL slug. Changing the URL releases
              the previous slug immediately.
            </DialogDescription>

            {renameError !== null ? (
              <div className="mt-4">
                <Alert tone="danger">
                  <AlertDescription>{renameError}</AlertDescription>
                </Alert>
              </div>
            ) : null}

            <form
              method="post"
              onSubmit={handleRenameSubmit}
              className="mt-4 space-y-4"
            >
              <Field name="rename-workspace-name">
                <FieldLabel htmlFor="rename-workspace-name">
                  Workspace name
                </FieldLabel>
                <Input
                  id="rename-workspace-name"
                  name="name"
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setRenameError(null);
                  }}
                  disabled={renameMutation.isPending}
                />
                <FieldDescription>
                  1 to {MAX_WORKSPACE_NAME_CODE_POINTS} characters.
                </FieldDescription>
              </Field>

              <Field name="rename-workspace-slug">
                <FieldLabel htmlFor="rename-workspace-slug">
                  Workspace URL slug
                </FieldLabel>
                <Input
                  id="rename-workspace-slug"
                  name="slug"
                  required
                  maxLength={63}
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.target.value);
                    setRenameError(null);
                  }}
                  disabled={renameMutation.isPending}
                />
                <FieldDescription>
                  URL preview:{" "}
                  <span className="font-mono text-ink">
                    {formatWorkspaceUrl(previewSlug)}
                  </span>
                </FieldDescription>
              </Field>

              {renameValidationError !== null && renameError === null ? (
                <p className="text-xs text-danger">{renameValidationError}</p>
              ) : null}

              <div className="flex justify-end gap-2">
                <DialogClose>Cancel</DialogClose>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    renameMutation.isPending || (!nameChanged && !slugChanged)
                  }
                >
                  {renameMutation.isPending ? "Saving..." : "Save changes"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogBackdrop />
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
          <DialogTitle>Create a new workspace</DialogTitle>
          <DialogDescription>
            Start a new isolated workspace with a default #general channel.
          </DialogDescription>
          <div className="mt-4">
            <CreateWorkspaceForm
              idPrefix={`menu-ws-${variant}`}
              onCreated={(createdSlug) => {
                setCreateOpen(false);
                window.location.assign(
                  `/w/${encodeURIComponent(createdSlug)}/channels/general`,
                );
              }}
            />
          </div>
          <div className="mt-4 flex justify-end">
            <DialogClose>Close</DialogClose>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>{view.workspace.name}</DialogTitle>
          <DialogDescription>
            Tenant-isolated Nech workspace routed through the API with
            PostgreSQL row-level security.
          </DialogDescription>
          <dl className="mt-4 space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">URL</dt>
              <dd className="font-mono font-medium text-ink">{workspaceUrl}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">Participant</dt>
              <dd className="font-medium text-ink">
                {view.viewer.displayName} ({view.viewer.role})
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">Joined channels</dt>
              <dd className="font-medium text-ink">{view.channels.length}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">Direct messages</dt>
              <dd className="font-medium text-ink">
                {view.directMessages.length}
              </dd>
            </div>
          </dl>
          <div className="mt-5 flex justify-end">
            <DialogClose>Close</DialogClose>
          </div>
        </DialogContent>
      </Dialog>

      {view.viewer.canManageWorkspace ? (
        <WorkspaceInvitesDialog
          view={view}
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          hideTrigger
        />
      ) : null}
    </>
  );
}
