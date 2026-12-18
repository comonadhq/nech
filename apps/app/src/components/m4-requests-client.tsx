"use client";

import type {
  GetRequestStatusResponseDto,
  RequestSummaryDto,
  WorkspaceShellParticipantDto,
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
  Checkbox,
  Field,
  FieldLabel,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@nech/ui";
import { Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  bindCursor,
  createFilterListGuard,
  createSelectionDetailGuard,
  mergePaginatedItems,
  resolveActiveDetail,
  resolveCursorForFilter,
  type BoundListCursor,
} from "../lib/list-sync";
import {
  getAssigneeRequestActions,
  isAmbiguousSubmissionStatus,
  isRequestTerminal,
  parseCreateRequestResponse,
  parseGetRequestStatusResponse,
  parseListRequestsResponse,
  requestStatusTone,
  resolveSubmissionKey,
  type PendingSubmissionKey,
} from "../lib/m4-client-model";
import type { M4ConversationOption } from "../lib/m4-page-context";
import {
  formatUtcDateTime,
  readApiErrorDto,
  readApiError,
  readJsonSafe,
} from "../lib/shared";
import {
  useWorkspaceChrome,
  MultiChoice,
  Check,
  Choice,
  ConfirmAction,
  useWorkspaceEvent,
} from "./workspace-chrome";

interface RequestsPanelProps {
  readonly lockedId?: string;
  readonly workspaceSlug: string;

  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly initialRequests: readonly RequestSummaryDto[];
  readonly initialHasMore?: boolean | undefined;
  readonly initialNextCursor?: string | null | undefined;
  readonly initialSelectedRequestId: string | null;
}

type RoleFilter = "claimable" | "any" | "requester" | "assignee";
type StatusFilter =
  | "all"
  | "open"
  | "terminal"
  | "requested"
  | "accepted"
  | "needs_input"
  | "submitted"
  | "completed"
  | "declined"
  | "failed"
  | "cancelled"
  | "expired";

interface RequestListFilter {
  readonly match?: boolean;
  readonly role: RoleFilter;
  readonly status: StatusFilter;
}

const INITIAL_REQUEST_FILTER: RequestListFilter = {
  role: "any",
  status: "all",
};

function serializeRequestFilter(filter: RequestListFilter): string {
  return String(filter.match ?? false) + `${filter.role}:${filter.status}`;
}

export function RequestsPanel({
  lockedId,
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  conversations,
  participants,
  initialRequests,
  initialHasMore = false,
  initialNextCursor = null,
  initialSelectedRequestId,
}: RequestsPanelProps): React.JSX.Element {
  const chrome = useWorkspaceChrome();
  const [pool, setPool] = React.useState(false);
  const [requiredCapabilities, setCapabilities] = React.useState<
    readonly string[]
  >([]);
  const [seconds, setSeconds] = React.useState("300");
  const [observed, bind] = React.useState<number | null | undefined>(undefined);
  const [stale, setStale] = React.useState(false);
  const [missing, setMissing] = React.useState(false);
  const channels = conversations.filter(
    (c) =>
      !c.archived &&
      (c.kind === "public_channel" || c.kind === "private_channel"),
  );
  const activeConversations = React.useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );
  const eligibleAssignees = React.useMemo(
    () => participants.filter((p) => p.participantId !== viewerParticipantId),
    [participants, viewerParticipantId],
  );
  const participantNames = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of participants) {
      map.set(p.participantId, p.displayName);
    }
    return map;
  }, [participants]);

  const [requests, setRequests] =
    React.useState<readonly RequestSummaryDto[]>(initialRequests);
  const [hasMore, setHasMore] = React.useState<boolean>(initialHasMore);
  const [nextCursorState, setNextCursorState] =
    React.useState<BoundListCursor | null>(
      initialHasMore
        ? bindCursor(
            serializeRequestFilter(INITIAL_REQUEST_FILTER),
            initialNextCursor,
          )
        : null,
    );
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [roleFilter, setRoleFilter] = React.useState<RoleFilter>(
    INITIAL_REQUEST_FILTER.role,
  );
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(
    INITIAL_REQUEST_FILTER.status,
  );
  const initialSelection =
    initialSelectedRequestId ?? initialRequests[0]?.id ?? null;
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialSelection,
  );
  const [detail, setDetail] =
    React.useState<GetRequestStatusResponseDto | null>(null);
  const [loadingList, setLoadingList] = React.useState(false);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [listError, setListError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState(false);

  const [conversationId, setConversationId] = React.useState<string>(
    activeConversations[0]?.id ?? "",
  );
  const [assigneeId, setAssigneeId] = React.useState<string>(
    eligibleAssignees[0]?.participantId ?? "",
  );
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [requiresReview, setRequiresReview] = React.useState(true);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const [transitionNote, setTransitionNote] = React.useState("");
  const [responseText, setResponseText] = React.useState("");

  const listGuardRef = React.useRef(
    createFilterListGuard(INITIAL_REQUEST_FILTER, serializeRequestFilter),
  );
  const detailGuardRef = React.useRef(
    createSelectionDetailGuard(initialSelection),
  );
  const pendingCreateRef = React.useRef<PendingSubmissionKey | null>(null);
  const pendingTransitionRef = React.useRef<PendingSubmissionKey | null>(null);

  const selectRequest = React.useCallback((nextId: string | null): void => {
    if (detailGuardRef.current.currentId() === nextId) return;
    detailGuardRef.current.select(nextId);
    setSelectedId(nextId);
    bind(undefined);
    setStale(false);
    setMissing(false);
    setDetail(null);
    setActionError(null);
    setActionNotice(null);
    setTransitionNote("");
    setResponseText("");
  }, []);

  React.useEffect(() => {
    const listGuard = listGuardRef.current;
    const detailGuard = detailGuardRef.current;
    return () => {
      listGuard.cancel();
      detailGuard.cancel();
    };
  }, []);

  const loadList = React.useCallback(
    async (
      filter: RequestListFilter,
      boundCursor: BoundListCursor | null = null,
    ): Promise<void> => {
      const guard = listGuardRef.current;
      const cursor = resolveCursorForFilter(boundCursor, guard.currentKey());
      if (boundCursor !== null && cursor === null) return;
      const started = guard.beginFor(filter);
      if (started === null) return;
      const { isLatest, signal, filterKey } = started;
      const appending = cursor !== null;
      if (appending) {
        setLoadingMore(true);
      } else {
        setLoadingList(true);
        setLoadingMore(false);
        setHasMore(false);
        setNextCursorState(null);
      }
      setListError(null);
      try {
        const url = new URL(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/requests`,
          window.location.origin,
        );
        url.searchParams.set("role", filter.role);
        if (lockedId) url.searchParams.set("conversationId", lockedId);
        if (filter.match) url.searchParams.set("matchCapabilities", "true");
        if (filter.status !== "all") {
          url.searchParams.set("status", filter.status);
        }
        if (cursor !== null) url.searchParams.set("cursor", cursor);
        const res = await fetch(url.toString(), {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        });
        if (!isLatest()) return;
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const raw = await readJsonSafe(res);
        if (!isLatest()) return;
        if (!res.ok) {
          setListError(readApiError(raw, "Unable to load requests."));
          return;
        }
        const parsed = parseListRequestsResponse(raw);
        if (parsed === undefined) {
          setListError("Received an invalid requests list payload.");
          return;
        }
        setRequests((prev) =>
          appending
            ? mergePaginatedItems(prev, parsed.requests, (item) => item.id)
            : parsed.requests,
        );
        setHasMore(parsed.hasMore);
        setNextCursorState(
          parsed.hasMore ? bindCursor(filterKey, parsed.nextCursor) : null,
        );
      } catch {
        if (!isLatest()) return;
        setListError("Network error while loading requests.");
      } finally {
        if (isLatest()) {
          if (appending) {
            setLoadingMore(false);
          } else {
            setLoadingList(false);
          }
        }
      }
    },
    [workspaceSlug, lockedId],
  );

  const applyFilter = React.useCallback(
    (nextFilter: RequestListFilter): void => {
      listGuardRef.current.setFilter(nextFilter);
      setRequests([]);
      setRoleFilter(nextFilter.role);
      setStatusFilter(nextFilter.status);
      setHasMore(false);
      setNextCursorState(null);
      void loadList(nextFilter);
    },
    [loadList],
  );

  const loadDetail = React.useCallback(
    async (requestId: string, rebind = false): Promise<void> => {
      const guard = detailGuardRef.current;
      const started = guard.beginFor(requestId);
      if (started === null) return;
      const { isLatest, signal } = started;
      setLoadingDetail(true);
      setActionError(null);
      try {
        const res = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/requests/${encodeURIComponent(requestId)}`,
          {
            method: "GET",
            cache: "no-store",
            headers: { accept: "application/json" },
            signal,
          },
        );
        if (!isLatest()) return;
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const raw = await readJsonSafe(res);
        if (!isLatest()) return;
        if (!res.ok) {
          setActionError(readApiError(raw, "Unable to load request details."));
          setDetail(null);
          return;
        }
        const parsed = parseGetRequestStatusResponse(raw);
        if (parsed === undefined) {
          setActionError("Received an invalid request detail payload.");
          return;
        }
        setDetail(parsed);
        if (rebind) {
          bind(parsed.request.lease?.token ?? null);
          setStale(false);
          setMissing(false);
        } else
          bind((previous) =>
            previous === undefined
              ? (parsed.request.lease?.token ?? null)
              : previous,
          );
      } catch {
        if (!isLatest()) return;
        setActionError("Network error while loading request details.");
      } finally {
        if (isLatest()) {
          setLoadingDetail(false);
        }
      }
    },
    [workspaceSlug],
  );

  React.useEffect(() => {
    if (selectedId !== null) {
      void loadDetail(selectedId);
    } else {
      detailGuardRef.current.cancel();
      setLoadingDetail(false);
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  React.useEffect(() => {
    if (lockedId) void loadList(listGuardRef.current.currentFilter());
  }, [lockedId, loadList]);
  useWorkspaceEvent(
    ["requests", "request-detail"],
    (intents) => {
      void loadList(listGuardRef.current.currentFilter());
      if (selectedId && intents.has("request-detail"))
        void loadDetail(selectedId);
    },
    { requestId: selectedId },
  );

  async function handleCreateRequest(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (creating) return;
    if (conversationId === "" || (!pool && assigneeId === "")) {
      setCreateError("Select both a conversation and an assignee.");
      return;
    }
    if (title.trim() === "" || body.trim() === "") {
      setCreateError("Title and request details are required.");
      return;
    }
    const payload = {
      conversationId,
      ...(pool
        ? { claimable: true, requiredCapabilities }
        : { assigneeParticipantId: assigneeId }),
      title: title.trim(),
      body: body.trim(),
      requiresReview,
    };
    const submission = resolveSubmissionKey(
      pendingCreateRef.current,
      JSON.stringify(payload),
      () => crypto.randomUUID(),
    );
    pendingCreateRef.current = submission;

    setCreating(true);
    setCreateError(null);
    setActionNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/requests`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            ...payload,
            idempotencyKey: submission.key,
          }),
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        if (!isAmbiguousSubmissionStatus(res.status)) {
          pendingCreateRef.current = null;
        }
        setCreateError(readApiError(raw, "Unable to create request."));
        return;
      }
      const parsed = parseCreateRequestResponse(raw);
      if (parsed === undefined) {
        setCreateError("Received an invalid create request response.");
        return;
      }
      pendingCreateRef.current = null;
      setTitle("");
      setBody("");
      if (detailGuardRef.current.matchesSelection(parsed.request.id)) {
        void loadDetail(parsed.request.id);
      } else {
        selectRequest(parsed.request.id);
      }
      setActionNotice(`Created request "${parsed.request.title}".`);
      await loadList(listGuardRef.current.currentFilter());
    } catch {
      setCreateError("Network error while creating request.");
    } finally {
      setCreating(false);
    }
  }

  async function runTransition(
    targetRequestId: string,
    action: string,
    extra: Readonly<Record<string, unknown>> = {},
  ): Promise<void> {
    if (
      busyAction ||
      !detailGuardRef.current.matchesSelection(targetRequestId)
    ) {
      return;
    }
    const needsToken =
      req?.claimable &&
      ["renew_lease", "release", "ask_input", "respond", "fail"].includes(
        action,
      );
    if (needsToken && (!observed || changed)) return;
    const lease = needsToken ? { leaseToken: observed } : {};
    const signature = JSON.stringify({ targetRequestId, action, extra, lease });
    const submission = resolveSubmissionKey(
      pendingTransitionRef.current,
      signature,
      () => crypto.randomUUID(),
    );
    pendingTransitionRef.current = submission;

    setBusyAction(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/requests/${encodeURIComponent(targetRequestId)}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            action,
            ...(action === "renew_lease"
              ? {}
              : { idempotencyKey: submission.key }),
            ...lease,
            ...extra,
          }),
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        if (!isAmbiguousSubmissionStatus(res.status)) {
          pendingTransitionRef.current = null;
        }
        if (detailGuardRef.current.matchesSelection(targetRequestId)) {
          const error = readApiErrorDto(raw);
          const code = error?.code;
          if (code === "CLAIM_LEASE_STALE") setStale(true);
          setMissing(code === "CLAIM_CAPABILITY_MISSING");
          const capabilities =
            chrome.status === "ready" ? chrome.viewer.capabilities : [];
          const required =
            req?.requiredCapabilities.filter(
              (tag) => !capabilities.includes(tag),
            ) ?? [];
          setActionError(
            code === "CLAIM_LEASE_STALE"
              ? "Your claim lease is no longer current. Reload the request."
              : code === "REQUEST_EXPIRED"
                ? "This request expired."
                : code === "CLAIM_CAPABILITY_MISSING"
                  ? "Missing capabilities · " + required.join(", ")
                  : req?.claimable && res.status === 403
                    ? "Only the current claimant can do this."
                    : needsToken && res.status === 400
                      ? "This action needs the claim token. Reload the request."
                      : readApiError(raw, "Unable to update request."),
          );
        }
        return;
      }
      pendingTransitionRef.current = null;
      const stillSelected =
        detailGuardRef.current.matchesSelection(targetRequestId);
      if (stillSelected && ["release", "claim"].includes(action)) {
        bind(undefined);
        setStale(false);
        setMissing(false);
      }
      if (stillSelected) {
        setTransitionNote("");
        setResponseText("");
        setActionNotice(`Action "${action}" recorded.`);
      }
      await Promise.all([
        loadList(listGuardRef.current.currentFilter()),
        stillSelected ? loadDetail(targetRequestId) : Promise.resolve(),
      ]);
    } catch {
      if (detailGuardRef.current.matchesSelection(targetRequestId)) {
        setActionError("Network error while updating request.");
      }
    } finally {
      setBusyAction(false);
    }
  }

  const activeDetail = resolveActiveDetail(
    detail,
    selectedId,
    (d) => d.request.id,
  );
  const req = activeDetail?.request ?? null;
  const isRequester =
    req !== null && req.requesterParticipantId === viewerParticipantId;
  const isAssignee =
    req !== null &&
    req.assigneeParticipantId !== null &&
    req.assigneeParticipantId === viewerParticipantId;
  const assigneeActions =
    req !== null ? getAssigneeRequestActions(req.status) : null;
  const changed =
    stale ||
    (observed !== undefined && observed !== (req?.lease?.token ?? null));
  const reqTerminal = req !== null && isRequestTerminal(req.status);

  function formatPoolBadgeLabel(item: RequestSummaryDto): string | null {
    if (!item.claimable) return null;
    if (item.assigneeParticipantId !== null) return "Claimed pool";
    if (isRequestTerminal(item.status)) {
      return `Unassigned pool (${item.status})`;
    }
    return "Open pool";
  }

  function formatAssigneeLabel(item: RequestSummaryDto): string {
    if (item.claimable) {
      if (item.assigneeParticipantId !== null) {
        const claimant =
          participantNames.get(item.assigneeParticipantId) ??
          item.assigneeParticipantId.slice(0, 8);
        return `Claimed pool (${claimant})`;
      }
      if (isRequestTerminal(item.status)) {
        return `Unassigned pool (${item.status})`;
      }
      return "Open pool";
    }
    if (item.assigneeParticipantId === null) {
      return "Unassigned";
    }
    return (
      participantNames.get(item.assigneeParticipantId) ??
      item.assigneeParticipantId.slice(0, 8)
    );
  }

  const Container = lockedId ? "section" : "main";
  return (
    <Container className="bg-canvas px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="text-2xl font-semibold text-ink">Requests</h1>

        <Card>
          <CardHeader>
            <CardTitle>Create request</CardTitle>
            <CardDescription>
              Assign a tracked request inside any active conversation you belong
              to.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {createError !== null ? (
              <div className="mb-4">
                <Alert tone="danger">
                  <AlertDescription>{createError}</AlertDescription>
                </Alert>
              </div>
            ) : null}
            <form
              onSubmit={(e) => void handleCreateRequest(e)}
              className="grid gap-4 md:grid-cols-2"
            >
              <div>
                {channels.length ? (
                  <Check
                    label="Open pool (claimable)"
                    checked={pool}
                    onChange={(on) => {
                      setPool(on);
                      if (on && !channels.some((c) => c.id === conversationId))
                        setConversationId(channels[0]?.id ?? "");
                    }}
                  />
                ) : null}
                <Select
                  value={conversationId}
                  onValueChange={(value) => {
                    if (typeof value === "string") setConversationId(value);
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Conversation
                  </SelectLabel>
                  <SelectTrigger disabled={creating || !!lockedId}>
                    <SelectValue placeholder="Select conversation" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      {(pool ? channels : activeConversations).map((conv) => (
                        <SelectItem key={conv.id} value={conv.id}>
                          {conv.label}
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>
              </div>

              <div>
                {pool ? (
                  <MultiChoice
                    label="Required capabilities"
                    limit={16}
                    values={requiredCapabilities}
                    onChange={setCapabilities}
                  />
                ) : (
                  <Select
                    value={assigneeId}
                    onValueChange={(value) => {
                      if (typeof value === "string") setAssigneeId(value);
                    }}
                  >
                    <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                      Assignee
                    </SelectLabel>
                    <SelectTrigger disabled={creating}>
                      <SelectValue placeholder="Select assignee" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectList>
                        {eligibleAssignees.map((member) => (
                          <SelectItem
                            key={member.participantId}
                            value={member.participantId}
                          >
                            {member.displayName} ({member.kind})
                          </SelectItem>
                        ))}
                      </SelectList>
                    </SelectContent>
                  </Select>
                )}
              </div>

              <Field className="md:col-span-2">
                <FieldLabel htmlFor="request-title-input">Title</FieldLabel>
                <Input
                  id="request-title-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Review release readiness checklist"
                  maxLength={200}
                  disabled={creating}
                />
              </Field>

              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="request-body-input">Request details</Label>
                <Textarea
                  id="request-body-input"
                  rows={3}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Describe the expected deliverable and acceptance checks..."
                  disabled={creating}
                />
              </div>

              <div className="flex items-center gap-2 md:col-span-2">
                <Checkbox
                  id="request-requires-review"
                  checked={requiresReview}
                  onCheckedChange={(checked) =>
                    setRequiresReview(checked === true)
                  }
                  disabled={creating}
                />
                <Label htmlFor="request-requires-review">
                  Require requester review before completion
                </Label>
              </div>

              <div className="md:col-span-2">
                <Button type="submit" variant="primary" disabled={creating}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{creating ? "Creating..." : "Create request"}</span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-12">
          <section
            aria-label="Workspace requests list"
            className="space-y-4 lg:col-span-5"
          >
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>All requests ({requests.length})</CardTitle>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={loadingList}
                    onClick={() =>
                      void loadList(listGuardRef.current.currentFilter())
                    }
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Refresh</span>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {roleFilter === "claimable" ? (
                  <Check
                    label="Match my capabilities"
                    checked={
                      listGuardRef.current.currentFilter().match ?? false
                    }
                    onChange={(match) =>
                      applyFilter({
                        ...listGuardRef.current.currentFilter(),
                        match,
                      })
                    }
                  />
                ) : null}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Select
                      value={roleFilter}
                      onValueChange={(val) => {
                        if (
                          val === "any" ||
                          val === "requester" ||
                          val === "claimable" ||
                          val === "assignee"
                        ) {
                          applyFilter({
                            role: val,
                            status: listGuardRef.current.currentFilter().status,
                          });
                        }
                      }}
                    >
                      <SelectLabel className="mb-1 block text-xs font-medium text-ink">
                        Role
                      </SelectLabel>
                      <SelectTrigger>
                        <SelectValue placeholder="Role" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectList>
                          <SelectItem value="any">Any role</SelectItem>
                          <SelectItem value="requester">Requester</SelectItem>
                          <SelectItem value="claimable">
                            Claimable pool
                          </SelectItem>
                          <SelectItem value="assignee">Assignee</SelectItem>
                        </SelectList>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Select
                      value={statusFilter}
                      onValueChange={(val) => {
                        if (
                          val === "all" ||
                          val === "open" ||
                          val === "terminal" ||
                          val === "requested" ||
                          val === "accepted" ||
                          val === "needs_input" ||
                          val === "submitted" ||
                          val === "completed" ||
                          val === "declined" ||
                          val === "failed" ||
                          val === "cancelled" ||
                          val === "expired"
                        ) {
                          applyFilter({
                            ...listGuardRef.current.currentFilter(),
                            status: val,
                          });
                        }
                      }}
                    >
                      <SelectLabel className="mb-1 block text-xs font-medium text-ink">
                        Status
                      </SelectLabel>
                      <SelectTrigger>
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectList>
                          <SelectItem value="all">All statuses</SelectItem>
                          <SelectItem value="open">Open</SelectItem>
                          <SelectItem value="terminal">Terminal</SelectItem>
                          <SelectItem value="requested">Requested</SelectItem>
                          <SelectItem value="accepted">Accepted</SelectItem>
                          <SelectItem value="needs_input">
                            Needs input
                          </SelectItem>
                          <SelectItem value="submitted">Submitted</SelectItem>
                          <SelectItem value="completed">Completed</SelectItem>
                          <SelectItem value="declined">Declined</SelectItem>
                          <SelectItem value="failed">Failed</SelectItem>
                          <SelectItem value="cancelled">Cancelled</SelectItem>
                          <SelectItem value="expired">Expired</SelectItem>
                        </SelectList>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {listError !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{listError}</AlertDescription>
                  </Alert>
                ) : null}

                {requests.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No requests match the current filter.
                  </p>
                ) : (
                  <ul className="space-y-2" data-testid="requests-list">
                    {requests.map((item) => {
                      const active = item.id === selectedId;
                      return (
                        <li key={item.id}>
                          <Button
                            type="button"
                            variant={active ? "primary" : "secondary"}
                            className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left"
                            data-testid="request-list-item"
                            data-request-id={item.id}
                            onClick={() => selectRequest(item.id)}
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="truncate font-medium">
                                {item.title}
                              </span>
                              <Badge tone={requestStatusTone(item.status)}>
                                {item.status}
                              </Badge>
                            </span>
                            <span className="text-xs opacity-80">
                              Assignee: {formatAssigneeLabel(item)}
                            </span>
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {hasMore &&
                resolveCursorForFilter(
                  nextCursorState,
                  serializeRequestFilter({
                    ...listGuardRef.current.currentFilter(),
                    status: statusFilter,
                  }),
                ) !== null ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={loadingList || loadingMore}
                    data-testid="load-more-requests"
                    onClick={() => {
                      const liveFilter = listGuardRef.current.currentFilter();
                      const liveKey = listGuardRef.current.currentKey();
                      const cursor = resolveCursorForFilter(
                        nextCursorState,
                        liveKey,
                      );
                      if (!loadingList && !loadingMore && cursor !== null) {
                        void loadList(liveFilter, nextCursorState);
                      }
                    }}
                  >
                    {loadingMore ? "Loading more..." : "Load more"}
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          </section>

          <section
            aria-label="Selected request details"
            className="space-y-4 lg:col-span-7"
          >
            <Card>
              <CardHeader>
                <CardTitle>
                  {req !== null ? req.title : "Request details"}{" "}
                  {req ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      render={
                        <Link
                          href={
                            "/w/" +
                            workspaceSlug +
                            "/governance?scope=request&requestId=" +
                            req.id
                          }
                        />
                      }
                    >
                      Policy
                    </Button>
                  ) : null}
                </CardTitle>
                {req !== null ? (
                  <CardDescription>
                    Status: {req.status} · Requester:{" "}
                    {participantNames.get(req.requesterParticipantId) ??
                      req.requesterParticipantId}{" "}
                    · Assignee: {formatAssigneeLabel(req)}
                  </CardDescription>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-4">
                {actionError !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>
                      {actionError}{" "}
                      {missing ? (
                        <Link
                          className="underline"
                          href={
                            "/w/" +
                            workspaceSlug +
                            "/agents?participantId=" +
                            viewerParticipantId
                          }
                        >
                          Edit my profile
                        </Link>
                      ) : null}
                    </AlertDescription>
                  </Alert>
                ) : null}
                {actionNotice !== null ? (
                  <Alert tone="success">
                    <AlertDescription>{actionNotice}</AlertDescription>
                  </Alert>
                ) : null}

                {loadingDetail && activeDetail === null ? (
                  <p className="text-sm text-ink-muted">Loading request...</p>
                ) : req === null || activeDetail === null ? (
                  <p className="text-sm text-ink-muted">
                    Select a request to inspect its timeline and perform
                    transitions.
                  </p>
                ) : (
                  <div className="space-y-4" data-testid="request-detail">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={requestStatusTone(req.status)}
                        data-testid="request-detail-status"
                      >
                        {req.status}
                      </Badge>
                      <Badge tone="neutral">
                        {req.requiresReview
                          ? "Review required"
                          : "Direct completion"}
                      </Badge>
                      {req.awaiting !== null ? (
                        <Badge tone="warning">Awaiting {req.awaiting}</Badge>
                      ) : null}
                      {req.overdue ? (
                        <Badge tone="danger">Overdue</Badge>
                      ) : null}
                      {formatPoolBadgeLabel(req) !== null ? (
                        <Badge tone="neutral" data-testid="request-pool-badge">
                          {formatPoolBadgeLabel(req)}
                        </Badge>
                      ) : null}
                    </div>

                    {req.claimable && req.requiredCapabilities.length > 0 ? (
                      <p className="text-xs text-ink-muted">
                        Required capabilities:{" "}
                        {req.requiredCapabilities.join(", ")}
                      </p>
                    ) : null}

                    <p className="whitespace-pre-wrap rounded-lg border border-edge bg-surface-subtle p-3 text-sm text-ink">
                      {req.body}
                    </p>

                    {req.status === "expired" ? (
                      <Alert tone="danger">This request expired.</Alert>
                    ) : null}
                    {req.claimable && changed ? (
                      <Alert tone="danger">
                        This claim changed. Reload the request before you
                        continue.{" "}
                        <Button onClick={() => void loadDetail(req.id, true)}>
                          Reload
                        </Button>
                      </Alert>
                    ) : null}
                    {req.claimable &&
                    !reqTerminal &&
                    ((req.status === "requested" && !isRequester) ||
                      isAssignee) ? (
                      <div className="space-y-2">
                        <Choice
                          label="Lease length (seconds)"
                          value={seconds}
                          options={["60", "300", "900", "1800", "3600"]}
                          onChange={setSeconds}
                        />
                        {req.status === "requested" ? (
                          <Button
                            disabled={busyAction || changed}
                            onClick={() =>
                              void runTransition(req.id, "claim", {
                                leaseSeconds: Number(seconds),
                              })
                            }
                          >
                            Claim
                          </Button>
                        ) : null}
                        {isAssignee && req.lease ? (
                          <>
                            <p>
                              Lease token {req.lease.token} ·{" "}
                              {req.lease.expiresAt
                                ? formatUtcDateTime(req.lease.expiresAt) +
                                  " UTC"
                                : "Paused"}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                disabled={
                                  busyAction || changed || !req.lease.expiresAt
                                }
                                onClick={() =>
                                  void runTransition(req.id, "renew_lease", {
                                    leaseSeconds: Number(seconds),
                                  })
                                }
                              >
                                Extend lease
                              </Button>
                              <ConfirmAction
                                label="Release claim"
                                disabled={busyAction || changed}
                                onConfirm={() =>
                                  void runTransition(
                                    req.id,
                                    "release",
                                    transitionNote.trim()
                                      ? { reason: transitionNote.trim() }
                                      : {},
                                  )
                                }
                              />
                            </div>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                    {!reqTerminal &&
                    (!req.claimable ||
                      isRequester ||
                      isAssignee ||
                      canManageWorkspace) ? (
                      <div className="space-y-3 rounded-lg border border-edge p-3">
                        <h2 className="text-sm font-semibold text-ink">
                          Transitions
                        </h2>
                        <div className="space-y-1.5">
                          <Label htmlFor="request-note-input">
                            Note, question, answer, feedback, or reason
                          </Label>
                          <Input
                            id="request-note-input"
                            value={transitionNote}
                            onChange={(e) => setTransitionNote(e.target.value)}
                            placeholder="Optional note or required prompt..."
                            disabled={busyAction}
                          />
                        </div>

                        {isAssignee &&
                        assigneeActions !== null &&
                        assigneeActions.canRespond ? (
                          <div className="space-y-1.5">
                            <Label htmlFor="request-response-input">
                              Response text
                            </Label>
                            <Textarea
                              id="request-response-input"
                              rows={2}
                              value={responseText}
                              onChange={(e) => setResponseText(e.target.value)}
                              placeholder="Enter response deliverable..."
                              disabled={busyAction}
                            />
                          </div>
                        ) : null}

                        <div className="flex flex-wrap gap-2">
                          {isAssignee &&
                          assigneeActions !== null &&
                          assigneeActions.canAccept ? (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={busyAction || changed}
                              onClick={() =>
                                void runTransition(req.id, "accept")
                              }
                            >
                              Accept
                            </Button>
                          ) : null}
                          {isAssignee &&
                          assigneeActions !== null &&
                          assigneeActions.canDecline ? (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={busyAction || changed}
                              onClick={() =>
                                void runTransition(
                                  req.id,
                                  "decline",
                                  transitionNote.trim() !== ""
                                    ? { reason: transitionNote.trim() }
                                    : {},
                                )
                              }
                            >
                              Decline
                            </Button>
                          ) : null}

                          {isAssignee &&
                          assigneeActions !== null &&
                          assigneeActions.canRespond ? (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={
                                busyAction ||
                                changed ||
                                responseText.trim() === ""
                              }
                              onClick={() =>
                                void runTransition(req.id, "respond", {
                                  text: responseText.trim(),
                                })
                              }
                            >
                              {req.claimable ? "Respond" : "Submit response"}
                            </Button>
                          ) : null}
                          {isAssignee &&
                          assigneeActions !== null &&
                          assigneeActions.canAskInput ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={
                                busyAction ||
                                changed ||
                                transitionNote.trim() === ""
                              }
                              onClick={() =>
                                void runTransition(req.id, "ask_input", {
                                  question: transitionNote.trim(),
                                })
                              }
                            >
                              {req.claimable ? "Ask for input" : "Ask input"}
                            </Button>
                          ) : null}
                          {isAssignee &&
                          assigneeActions !== null &&
                          assigneeActions.canFail ? (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={busyAction || changed}
                              onClick={() =>
                                void runTransition(
                                  req.id,
                                  "fail",
                                  transitionNote.trim() !== ""
                                    ? { reason: transitionNote.trim() }
                                    : {},
                                )
                              }
                            >
                              {req.claimable ? "Fail" : "Mark failed"}
                            </Button>
                          ) : null}

                          {isRequester && req.status === "needs_input" ? (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={
                                busyAction ||
                                changed ||
                                transitionNote.trim() === ""
                              }
                              onClick={() =>
                                void runTransition(req.id, "provide_input", {
                                  answer: transitionNote.trim(),
                                })
                              }
                            >
                              Provide input
                            </Button>
                          ) : null}

                          {isRequester && req.status === "submitted" ? (
                            <>
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={busyAction}
                                onClick={() =>
                                  void runTransition(
                                    req.id,
                                    "complete",
                                    transitionNote.trim() !== ""
                                      ? { note: transitionNote.trim() }
                                      : {},
                                  )
                                }
                              >
                                Complete
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={
                                  busyAction ||
                                  changed ||
                                  transitionNote.trim() === ""
                                }
                                onClick={() =>
                                  void runTransition(req.id, "return", {
                                    feedback: transitionNote.trim(),
                                  })
                                }
                              >
                                Return for changes
                              </Button>
                            </>
                          ) : null}

                          {isRequester ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busyAction || changed}
                              onClick={() =>
                                void runTransition(
                                  req.id,
                                  "cancel",
                                  transitionNote.trim() !== ""
                                    ? { reason: transitionNote.trim() }
                                    : {},
                                )
                              }
                            >
                              Cancel request
                            </Button>
                          ) : null}

                          {canManageWorkspace && !isRequester ? (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={busyAction || changed}
                              onClick={() =>
                                void runTransition(
                                  req.id,
                                  "admin_cancel",
                                  transitionNote.trim() !== ""
                                    ? { reason: transitionNote.trim() }
                                    : {},
                                )
                              }
                            >
                              Admin cancel
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {activeDetail.responses.length > 0 ? (
                      <div className="space-y-2">
                        <h2 className="text-sm font-semibold text-ink">
                          Responses ({activeDetail.responses.length})
                        </h2>
                        <ol className="space-y-2">
                          {activeDetail.responses.map((resp) => (
                            <li
                              key={resp.id}
                              className="rounded-lg border border-edge bg-surface-subtle p-3 text-sm"
                            >
                              <div className="flex items-center justify-between text-xs text-ink-muted">
                                <span>Attempt #{resp.attempt}</span>
                                <span>
                                  {formatUtcDateTime(resp.createdAt)} UTC
                                </span>
                              </div>
                              <p className="mt-1 whitespace-pre-wrap text-ink">
                                {resp.text}
                              </p>
                            </li>
                          ))}
                        </ol>
                      </div>
                    ) : null}

                    <div className="space-y-2">
                      <h2 className="text-sm font-semibold text-ink">
                        Transition history ({activeDetail.transitions.length})
                      </h2>
                      <ol className="space-y-2">
                        {activeDetail.transitions.map((tr) => (
                          <li
                            key={tr.id}
                            className="rounded-lg border border-edge p-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-ink">
                                #{tr.seq} · {tr.action} (
                                {tr.fromStatus ?? "new"} -&gt; {tr.toStatus})
                              </span>
                              <span className="text-ink-muted">
                                {formatUtcDateTime(tr.occurredAt)} UTC
                              </span>
                            </div>
                            {tr.note !== null ? (
                              <p className="mt-1 text-ink-secondary">
                                {tr.note}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ol>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </Container>
  );
}
