"use client";

import type {
  WorkspaceInviteSummaryDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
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
  Separator,
  Textarea,
} from "@nech/ui";
import {
  Archive,
  ArrowLeftRight,
  Check,
  Copy,
  MessageSquarePlus,
  Plus,
  Settings,
  Trash2,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { isRecord, readApiError } from "../lib/shared";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { CreateWorkspaceForm } from "./create-workspace-form";

function slugifyChannel(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export function WorkspaceSwitcherDialog({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger
        aria-label="Switch or create workspace"
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
      >
        <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogTitle>Switch or create workspace</DialogTitle>
        <DialogDescription>
          Jump to another workspace or create a new isolated workspace.
        </DialogDescription>

        <div className="mt-4 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Your workspaces
          </p>
          <ul className="space-y-1.5">
            {view.memberships.map((ws) => {
              const isCurrent = ws.workspaceId === view.workspace.id;
              return (
                <li key={ws.workspaceId}>
                  <Button
                    variant={isCurrent ? "secondary" : "ghost"}
                    size="sm"
                    className="w-full justify-between"
                    render={<Link href={`/w/${ws.workspaceSlug}`} />}
                    onClick={() => setOpen(false)}
                  >
                    <span className="truncate font-medium">
                      {ws.workspaceName}{" "}
                      <span className="font-mono text-xs text-ink-muted">
                        /{ws.workspaceSlug}
                      </span>
                    </span>
                    <Badge tone={isCurrent ? "accent" : "neutral"}>
                      {ws.role}
                    </Badge>
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>

        <Separator className="my-5" />

        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Create a new workspace
          </p>
          <CreateWorkspaceForm
            idPrefix="switcher-ws"
            onCreated={(createdSlug) => {
              setOpen(false);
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
  );
}

function parseInvitesArray(raw: unknown): readonly WorkspaceInviteSummaryDto[] {
  if (!isRecord(raw) || !Array.isArray(raw.invites)) return [];
  const results: WorkspaceInviteSummaryDto[] = [];
  for (const item of raw.invites) {
    if (
      isRecord(item) &&
      typeof item.id === "string" &&
      (item.role === "admin" || item.role === "member") &&
      typeof item.createdByParticipantId === "string" &&
      (item.redeemedByParticipantId === null ||
        typeof item.redeemedByParticipantId === "string") &&
      (item.redeemedAt === null || typeof item.redeemedAt === "string") &&
      (item.revokedAt === null || typeof item.revokedAt === "string") &&
      typeof item.expiresAt === "string" &&
      typeof item.createdAt === "string" &&
      (item.status === "active" ||
        item.status === "redeemed" ||
        item.status === "revoked" ||
        item.status === "expired" ||
        item.status === "issuer_invalid")
    ) {
      results.push({
        id: item.id,
        role: item.role,
        createdByParticipantId: item.createdByParticipantId,
        redeemedByParticipantId: item.redeemedByParticipantId,
        redeemedAt: item.redeemedAt,
        revokedAt: item.revokedAt,
        expiresAt: item.expiresAt,
        createdAt: item.createdAt,
        status: item.status,
      });
    }
  }
  return results;
}

export function WorkspaceInvitesDialog({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const workspaceSlug = view.workspace.slug;
  const isOwner = view.viewer.role === "owner";
  const [open, setOpen] = React.useState(false);
  const [role, setRole] = React.useState<"member" | "admin">("member");
  const [expiresInHours, setExpiresInHours] = React.useState("72");
  const [invites, setInvites] = React.useState<
    readonly WorkspaceInviteSummaryDto[]
  >([]);
  const [loading, setLoading] = React.useState(false);
  const [issuing, setIssuing] = React.useState(false);
  const [revokingId, setRevokingId] = React.useState<string | null>(null);
  const [issuedLink, setIssuedLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const loadSeqRef = React.useRef(0);
  const loadAbortRef = React.useRef<AbortController | null>(null);

  const loadInvites = React.useCallback(async (): Promise<void> => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites`,
        { method: "GET", cache: "no-store", signal: controller.signal },
      );
      if (loadSeqRef.current !== seq || controller.signal.aborted) {
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (loadSeqRef.current !== seq || controller.signal.aborted) {
        return;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to load invites."));
        return;
      }
      setInvites(parseInvitesArray(payload));
    } catch {
      if (loadSeqRef.current !== seq || controller.signal.aborted) {
        return;
      }
      setErrorMessage("Network error while loading workspace invites.");
    } finally {
      if (loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [workspaceSlug]);

  React.useEffect(() => {
    if (!open) {
      loadAbortRef.current?.abort();
      loadAbortRef.current = null;
      setIssuedLink(null);
      setCopied(false);
      return;
    }
    void loadInvites();
    return () => {
      loadAbortRef.current?.abort();
      loadAbortRef.current = null;
    };
  }, [open, loadInvites]);

  async function handleIssue(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (issuing) return;
    setIssuing(true);
    setErrorMessage(null);
    setIssuedLink(null);
    setCopied(false);

    try {
      const hours = Number.parseInt(expiresInHours, 10);
      const response = await fetch(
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
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to issue invite."));
        return;
      }
      if (isRecord(payload) && typeof payload.rawToken === "string") {
        setIssuedLink(
          `${window.location.origin}/invite/${encodeURIComponent(payload.rawToken)}`,
        );
      }
      await loadInvites();
    } catch {
      setErrorMessage("Network error while issuing invite.");
    } finally {
      setIssuing(false);
    }
  }

  async function handleRevoke(inviteId: string): Promise<void> {
    setRevokingId(inviteId);
    setErrorMessage(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/invites?inviteId=${encodeURIComponent(inviteId)}`,
        { method: "DELETE", headers: { accept: "application/json" } },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to revoke invite."));
        return;
      }
      await loadInvites();
    } catch {
      setErrorMessage("Network error while revoking invite.");
    } finally {
      setRevokingId(null);
    }
  }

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
              <div className="mt-2 flex items-center gap-2">
                <Input
                  readOnly
                  aria-label="Generated invite link"
                  value={issuedLink}
                  className="font-mono text-xs"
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

        <form onSubmit={(e) => void handleIssue(e)} className="mt-4 space-y-4">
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
                  className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2 text-xs"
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
                      onClick={() => void handleRevoke(invite.id)}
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

export function CreateChannelDialog({
  view,
  onCreated,
}: {
  readonly view: WorkspaceShellView;
  readonly onCreated: (channelSlug: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [purpose, setPurpose] = React.useState("");
  const [kind, setKind] = React.useState<"public_channel" | "private_channel">(
    "public_channel",
  );
  const [initialInstructions, setInitialInstructions] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setErrorMessage(null);
    setSubmitting(true);

    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/channels`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            slug: slug.trim().toLowerCase(),
            name: name.trim(),
            purpose: purpose.trim(),
            kind,
            ...(view.viewer.canManageWorkspace &&
            initialInstructions.trim() !== ""
              ? { initialInstructions }
              : {}),
          }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to create channel."));
        return;
      }
      const createdSlug =
        isRecord(payload) && typeof payload.slug === "string"
          ? payload.slug
          : slug.trim().toLowerCase();
      setOpen(false);
      setName("");
      setSlug("");
      setSlugEdited(false);
      setPurpose("");
      setKind("public_channel");
      setInitialInstructions("");
      onCreated(createdSlug);
    } catch {
      setErrorMessage("Network error while creating channel.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger
        aria-label="Create channel"
        className="inline-flex h-6 w-6 items-center justify-center rounded text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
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

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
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
              disabled={submitting || name.trim() === "" || slug.trim() === ""}
            >
              {submitting ? "Creating..." : "Create channel"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewDirectMessageDialog({
  view,
  onOpened,
}: {
  readonly view: WorkspaceShellView;
  readonly onOpened: (conversationId: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<readonly string[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const eligibleParticipants = React.useMemo(
    () =>
      view.participants.filter(
        (participant) =>
          participant.participantId !== view.viewer.participantId &&
          participant.kind !== "external_contact",
      ),
    [view.participants, view.viewer.participantId],
  );

  function toggleParticipant(participantId: string): void {
    setSelectedIds((prev) =>
      prev.includes(participantId)
        ? prev.filter((id) => id !== participantId)
        : [...prev, participantId],
    );
  }

  async function handleStart(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submitting || selectedIds.length === 0) return;
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/direct-messages`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ participantIds: selectedIds }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(
          readApiError(payload, "Unable to open direct message."),
        );
        return;
      }
      if (isRecord(payload) && typeof payload.conversationId === "string") {
        setOpen(false);
        setSelectedIds([]);
        onOpened(payload.conversationId);
      }
    } catch {
      setErrorMessage("Network error while opening direct message.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger
        aria-label="New direct message"
        className="inline-flex h-6 w-6 items-center justify-center rounded text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogTitle>New direct message</DialogTitle>
        <DialogDescription>
          Pick one participant for a deduplicated 1-to-1 DM, or two or more for
          a group DM.
        </DialogDescription>

        {errorMessage !== null ? (
          <div className="mt-4">
            <Alert tone="danger">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        <form onSubmit={(e) => void handleStart(e)} className="mt-4 space-y-4">
          {eligibleParticipants.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No other active internal participants are in this workspace yet.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {eligibleParticipants.map((participant) => {
                const selected = selectedIds.includes(
                  participant.participantId,
                );
                return (
                  <li key={participant.participantId}>
                    <Button
                      type="button"
                      variant={selected ? "primary" : "secondary"}
                      size="sm"
                      aria-pressed={selected}
                      onClick={() =>
                        toggleParticipant(participant.participantId)
                      }
                      className="w-full justify-between"
                    >
                      <span className="truncate">
                        {participant.displayName}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs">
                        <span>{participant.kind}</span>
                        {selected ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : null}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex justify-end gap-2">
            <DialogClose>Cancel</DialogClose>
            <Button
              type="submit"
              variant="primary"
              disabled={submitting || selectedIds.length === 0}
            >
              {submitting
                ? "Opening..."
                : selectedIds.length > 1
                  ? `Start group DM (${selectedIds.length})`
                  : "Start DM"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ChannelSettingsDialog({
  workspaceSlug,
  channel,
  onUpdated,
  onArchived,
}: {
  readonly workspaceSlug: string;
  readonly channel: WorkspaceShellChannelDto;
  readonly onUpdated: (nextSlug: string) => void;
  readonly onArchived: () => void;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState(channel.name);
  const [slug, setSlug] = React.useState(channel.slug);
  const [purpose, setPurpose] = React.useState(channel.purpose);
  const [saving, setSaving] = React.useState(false);
  const [archiving, setArchiving] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    setName(channel.name);
    setSlug(channel.slug);
    setPurpose(channel.purpose);
    setErrorMessage(null);
  }, [
    channel.conversationId,
    channel.name,
    channel.slug,
    channel.purpose,
    open,
  ]);

  async function handleSave(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (saving || archiving) return;
    setSaving(true);
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            conversationId: channel.conversationId,
            name: name.trim(),
            purpose: purpose.trim(),
            ...(channel.slug !== "general"
              ? { slug: slug.trim().toLowerCase() }
              : {}),
          }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to update channel."));
        return;
      }
      const nextSlug =
        isRecord(payload) && typeof payload.slug === "string"
          ? payload.slug
          : channel.slug;
      setOpen(false);
      onUpdated(nextSlug);
    } catch {
      setErrorMessage("Network error while updating channel.");
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(): Promise<void> {
    if (saving || archiving || channel.slug === "general") return;
    setArchiving(true);
    setErrorMessage(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels?conversationId=${encodeURIComponent(channel.conversationId)}`,
        { method: "DELETE", headers: { accept: "application/json" } },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to archive channel."));
        return;
      }
      setOpen(false);
      onArchived();
    } catch {
      setErrorMessage("Network error while archiving channel.");
    } finally {
      setArchiving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger
        aria-label="Channel settings"
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-edge bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-hover cursor-pointer"
      >
        <Settings className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Settings</span>
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-w-md">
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

        <form onSubmit={(e) => void handleSave(e)} className="mt-4 space-y-4">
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

          <div className="flex items-center justify-between gap-2 pt-2">
            {channel.slug !== "general" && channel.archivedAt === null ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving || archiving}
                onClick={() => void handleArchive()}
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
                <Button type="submit" variant="primary" disabled={saving}>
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
