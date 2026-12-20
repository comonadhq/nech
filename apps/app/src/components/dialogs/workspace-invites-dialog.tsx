"use client";

import type { WorkspaceInviteSummaryDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
  toast,
} from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Trash2, UserPlus } from "lucide-react";
import * as React from "react";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import {
  parseInviteSummary,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";

export function WorkspaceInvitesDialog({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceSlug = view.workspace.slug;
  const isOwner = view.viewer.role === "owner";
  const [open, setOpen] = React.useState(false);
  const [role, setRole] = React.useState<"member" | "admin">("member");
  const [expiresInHours, setExpiresInHours] = React.useState("72");
  const [issuedLink, setIssuedLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [mutationError, setMutationError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setIssuedLink(null);
      setCopied(false);
      setMutationError(null);
    }
  }, [open]);

  const invitesQueryKey = ["workspace-invites", workspaceSlug] as const;

  const invitesQuery = useQuery<readonly WorkspaceInviteSummaryDto[], Error>({
    queryKey: invitesQueryKey,
    enabled: open,
    retry: false,
    queryFn: async ({ signal }) => {
      let response: Response;
      try {
        response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites`,
          { method: "GET", cache: "no-store", signal },
        );
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          throw err;
        }
        throw new Error("Network error while loading workspace invites.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to load invites."));
      }
      return isRecord(payload) && Array.isArray(payload.invites)
        ? payload.invites
            .map(parseInviteSummary)
            .filter(
              (item): item is WorkspaceInviteSummaryDto => item !== undefined,
            )
        : [];
    },
  });

  const issueMutation = useMutation<string | null, Error, void>({
    mutationFn: async () => {
      const hours = Number.parseInt(expiresInHours, 10);
      let response: Response;
      try {
        response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
            },
            body: JSON.stringify({
              role: isOwner ? role : "member",
              expiresInHours: Number.isSafeInteger(hours) ? hours : 72,
            }),
          },
        );
      } catch {
        throw new Error("Network error while issuing invite.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to issue invite."));
      }
      return isRecord(payload) && typeof payload.rawToken === "string"
        ? `${window.location.origin}/invite/${encodeURIComponent(payload.rawToken)}`
        : null;
    },
    onMutate: () => {
      setMutationError(null);
      setIssuedLink(null);
      setCopied(false);
    },
    onSuccess: async (link) => {
      if (link !== null) {
        setIssuedLink(link);
      }
      toast.success("Invite link created");
      await queryClient.invalidateQueries({ queryKey: invitesQueryKey });
    },
    onError: (err) => {
      setMutationError(err.message);
    },
  });

  const revokeMutation = useMutation<void, Error, string>({
    mutationFn: async (inviteId) => {
      let response: Response;
      try {
        response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites?inviteId=${encodeURIComponent(inviteId)}`,
          { method: "DELETE", headers: { accept: "application/json" } },
        );
      } catch {
        throw new Error("Network error while revoking invite.");
      }
      const payload = await readJsonSafe(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, "Unable to revoke invite."));
      }
    },
    onMutate: () => {
      setMutationError(null);
    },
    onSuccess: async () => {
      toast.success("Invite revoked");
      await queryClient.invalidateQueries({ queryKey: invitesQueryKey });
    },
    onError: (err) => {
      setMutationError(err.message);
    },
  });

  function handleIssue(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (issueMutation.isPending) return;
    issueMutation.mutate();
  }

  const invites = invitesQuery.data ?? [];
  const loading = invitesQuery.isPending;
  const issuing = issueMutation.isPending;
  const revokingId = revokeMutation.isPending
    ? (revokeMutation.variables ?? null)
    : null;
  const errorMessage =
    mutationError ?? (invitesQuery.isError ? invitesQuery.error.message : null);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger
        aria-label="Invite members"
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
      >
        <UserPlus className="h-4 w-4" aria-hidden="true" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogTitle>Invite to {view.workspace.name}</DialogTitle>
        <DialogDescription>
          Generate a single-use invite link. The secret URL is shown once and
          never stored in plaintext.
        </DialogDescription>

        {errorMessage !== null ? (
          <div className="mt-4">
            <Alert tone="danger">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        {issuedLink !== null ? (
          <div className="mt-4">
            <Alert tone="success">
              <AlertTitle>One-time invite link created</AlertTitle>
              <AlertDescription>
                Copy this link now. Closing this dialog hides the token
                permanently.
              </AlertDescription>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Input
                  readOnly
                  aria-label="Generated invite link"
                  value={issuedLink}
                  className="min-w-0 flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(issuedLink);
                    setCopied(true);
                  }}
                >
                  {copied ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </Button>
              </div>
            </Alert>
          </div>
        ) : null}

        <form onSubmit={handleIssue} className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Select
                value={isOwner ? role : "member"}
                onValueChange={(nextValue) => {
                  if (nextValue === "admin" || nextValue === "member") {
                    setRole(nextValue);
                  }
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Role
                </SelectLabel>
                <SelectTrigger disabled={!isOwner || issuing}>
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="member">Member</SelectItem>
                    {isOwner ? (
                      <SelectItem value="admin">Admin</SelectItem>
                    ) : null}
                  </SelectList>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Select
                value={expiresInHours}
                onValueChange={(nextValue) => {
                  if (typeof nextValue === "string") {
                    setExpiresInHours(nextValue);
                  }
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Expires in
                </SelectLabel>
                <SelectTrigger disabled={issuing}>
                  <SelectValue placeholder="Select expiry" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="24">24 hours</SelectItem>
                    <SelectItem value="72">72 hours</SelectItem>
                    <SelectItem value="168">7 days</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
          </div>

          <Button
            type="submit"
            variant="primary"
            disabled={issuing}
            className="w-full"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>{issuing ? "Creating invite..." : "Create invite link"}</span>
          </Button>
        </form>

        <Separator className="my-5" />

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Existing invites
          </p>
          {loading ? (
            <p className="text-xs text-ink-muted">Loading invites...</p>
          ) : invites.length === 0 ? (
            <p className="text-xs text-ink-muted">No invites issued yet.</p>
          ) : (
            <ul className="space-y-2">
              {invites.map((invite) => (
                <li
                  key={invite.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <Badge
                        tone={
                          invite.status === "active" ? "success" : "neutral"
                        }
                      >
                        {invite.status}
                      </Badge>
                      <Badge tone="accent">{invite.role}</Badge>
                    </div>
                    <p className="truncate font-mono text-[11px] text-ink-muted">
                      {invite.id.slice(0, 8)} · expires{" "}
                      {invite.expiresAt.slice(0, 16).replace("T", " ")} UTC
                    </p>
                  </div>
                  {invite.status === "active" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={revokingId === invite.id}
                      onClick={() => revokeMutation.mutate(invite.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {revokingId === invite.id ? "Revoking..." : "Revoke"}
                      </span>
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-5 flex justify-end">
          <DialogClose>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
