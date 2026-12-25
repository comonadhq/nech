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
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import {
  beginEphemeralMutation,
  cancelEphemeralMutation,
  clearIssuedInviteLink,
  closeInviteSecretSession,
  consumeEphemeralMutation,
  EPHEMERAL_MUTATION_OPTIONS,
  initialEphemeralMutationState,
  initialInviteSecretSession,
  openInviteSecretSession,
  receiveIssuedInviteLink,
  resolveVisibleInviteSession,
  settleEphemeralMutation,
  type EphemeralMutationState,
  type InviteSecretSessionState,
} from "../../lib/ephemeral-mutation";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import {
  parseInviteSummary,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";

interface PendingInviteIssue {
  readonly role: "member" | "admin";
  readonly expiresInHours: number;
  readonly session: number;
  readonly targetWorkspaceSlug: string;
  readonly targetWorkspaceId: string;
}

export function WorkspaceInvitesDialog({
  view,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  hideTrigger = false,
}: {
  readonly view: WorkspaceShellView;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly hideTrigger?: boolean | undefined;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceSlug = view.workspace.slug;
  const workspaceId = view.workspace.id;
  const isOwner = view.viewer.role === "owner";
  const [inviteSession, setInviteSession] =
    React.useState<InviteSecretSessionState>(() =>
      initialInviteSecretSession(workspaceSlug),
    );
  const inviteSessionRef =
    React.useRef<InviteSecretSessionState>(inviteSession);
  const [role, setRole] = React.useState<"member" | "admin">("member");
  const [expiresInHours, setExpiresInHours] = React.useState("72");
  const [copied, setCopied] = React.useState(false);
  const [mutationError, setMutationError] = React.useState<string | null>(null);
  const mountedRef = React.useRef(true);
  const prevWorkspaceSlugRef = React.useRef(workspaceSlug);
  const issueSlotRef = React.useRef<EphemeralMutationState<PendingInviteIssue>>(
    initialEphemeralMutationState(),
  );

  const applyInviteSession = React.useCallback(
    (
      updater: (previous: InviteSecretSessionState) => InviteSecretSessionState,
    ): void => {
      const next = updater(inviteSessionRef.current);
      inviteSessionRef.current = next;
      setInviteSession(next);
    },
    [],
  );

  React.useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inviteSessionRef.current = closeInviteSecretSession(
        inviteSessionRef.current,
      );
      issueSlotRef.current = cancelEphemeralMutation(
        issueSlotRef.current,
      ).state;
    };
  }, []);

  React.useEffect(() => {
    if (prevWorkspaceSlugRef.current === workspaceSlug) return;
    prevWorkspaceSlugRef.current = workspaceSlug;
    applyInviteSession((previous) =>
      closeInviteSecretSession(previous, workspaceSlug),
    );
    setCopied(false);
    setMutationError(null);
  }, [workspaceSlug, applyInviteSession]);

  React.useEffect(() => {
    if (controlledOpen === undefined) return;
    if (controlledOpen) {
      applyInviteSession((previous) =>
        previous.open && previous.workspaceSlug === workspaceSlug
          ? previous
          : openInviteSecretSession(previous, workspaceSlug),
      );
    } else {
      applyInviteSession((previous) =>
        !previous.open && previous.workspaceSlug === workspaceSlug
          ? previous
          : closeInviteSecretSession(previous, workspaceSlug),
      );
      setCopied(false);
      setMutationError(null);
    }
  }, [controlledOpen, workspaceSlug, applyInviteSession]);

  const visibleSession = resolveVisibleInviteSession(
    inviteSession,
    workspaceSlug,
  );
  const open = controlledOpen ?? visibleSession.open;
  const issuedLink = visibleSession.issuedLink;
  const workspaceMatches = inviteSession.workspaceSlug === workspaceSlug;
  const invitesQueryKey = ["workspace-invites", workspaceId] as const;

  const invitesQuery = useQuery<readonly WorkspaceInviteSummaryDto[], Error>({
    queryKey: invitesQueryKey,
    enabled: open,
    retry: false,
    queryFn: async ({ signal }) => {
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites`,
          {
            method: "GET",
            cache: "no-store",
            headers: { [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId },
            signal,
          },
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

  const issueMutation = useMutation<void, Error, number>({
    ...EPHEMERAL_MUTATION_OPTIONS,
    mutationFn: async (runId) => {
      const consumed = consumeEphemeralMutation(issueSlotRef.current, runId);
      issueSlotRef.current = consumed.state;
      const pending = consumed.payload;
      if (pending === null) return;

      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(pending.targetWorkspaceSlug)}/invites`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: pending.targetWorkspaceId,
            },
            body: JSON.stringify({
              role: pending.role,
              expiresInHours: pending.expiresInHours,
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
      const rawToken =
        isRecord(payload) && typeof payload.rawToken === "string"
          ? payload.rawToken
          : null;
      if (mountedRef.current) {
        const previousSession = inviteSessionRef.current;
        const nextSession = receiveIssuedInviteLink(previousSession, {
          workspaceSlug: pending.targetWorkspaceSlug,
          requestSession: pending.session,
          rawToken,
          origin: window.location.origin,
        });
        if (nextSession !== previousSession) {
          inviteSessionRef.current = nextSession;
          setInviteSession(nextSession);
          toast.success("Invite link created");
        }
      }
      await queryClient.invalidateQueries({
        queryKey: ["workspace-invites", pending.targetWorkspaceId],
      });
    },
  });

  const revokeMutation = useMutation<void, Error, string>({
    mutationFn: async (inviteId) => {
      let response: Response;
      try {
        response = await fetchWorkspaceApi(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites?inviteId=${encodeURIComponent(inviteId)}`,
          {
            method: "DELETE",
            headers: {
              accept: "application/json",
              [EXPECTED_WORKSPACE_ID_HEADER]: workspaceId,
            },
          },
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

  function handleOpenChange(nextOpen: boolean): void {
    controlledOnOpenChange?.(nextOpen);
    if (nextOpen) {
      applyInviteSession((previous) =>
        openInviteSecretSession(previous, workspaceSlug),
      );
      return;
    }
    applyInviteSession((previous) =>
      closeInviteSecretSession(previous, workspaceSlug),
    );
    setCopied(false);
    setMutationError(null);
  }

  function handleIssue(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (issueMutation.isPending) return;
    if (
      !inviteSessionRef.current.open ||
      inviteSessionRef.current.workspaceSlug !== workspaceSlug
    ) {
      return;
    }
    const hours = Number.parseInt(expiresInHours, 10);
    const requestSession = inviteSessionRef.current.session;
    const requestWorkspaceSlug = workspaceSlug;
    const started = beginEphemeralMutation(issueSlotRef.current, {
      role: isOwner ? role : "member",
      expiresInHours: Number.isSafeInteger(hours) ? hours : 72,
      session: requestSession,
      targetWorkspaceSlug: requestWorkspaceSlug,
      targetWorkspaceId: workspaceId,
    });
    if (!started.accepted) return;
    issueSlotRef.current = started.state;
    setMutationError(null);
    setCopied(false);
    applyInviteSession(clearIssuedInviteLink);
    void (async () => {
      try {
        await issueMutation.mutateAsync(started.runId);
      } catch (err: unknown) {
        if (
          mountedRef.current &&
          inviteSessionRef.current.open &&
          inviteSessionRef.current.workspaceSlug === requestWorkspaceSlug &&
          inviteSessionRef.current.session === requestSession
        ) {
          setMutationError(
            err instanceof Error ? err.message : "Unable to issue invite.",
          );
        }
      } finally {
        const settled = settleEphemeralMutation(
          issueSlotRef.current,
          started.runId,
        );
        issueSlotRef.current = settled.state;
        if (settled.shouldResetMutation) {
          issueMutation.reset();
        }
      }
    })();
  }

  const invites = invitesQuery.data ?? [];
  const loading = invitesQuery.isPending;
  const issuing = issueMutation.isPending;
  const revokingId = revokeMutation.isPending
    ? (revokeMutation.variables ?? null)
    : null;
  const errorMessage = workspaceMatches
    ? (mutationError ??
      (invitesQuery.isError ? invitesQuery.error.message : null))
    : null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {!hideTrigger ? (
        <DialogTrigger
          aria-label="Invite members"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
        </DialogTrigger>
      ) : null}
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

        <form method="post" onSubmit={handleIssue} className="mt-4 space-y-4">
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
