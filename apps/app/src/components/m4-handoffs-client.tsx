"use client";

import type {
  ArtefactListItemDto,
  GetHandoffResponseDto,
  HandoffSummaryDto,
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
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Textarea,
} from "@nech/ui";
import { ArrowLeft, Download, Package, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  artefactScanTone,
  createFilterListGuard,
  createLatestRequestGuard,
  createSelectionDetailGuard,
  formatByteSize,
  formatUtcDateTime,
  getRecipientHandoffActions,
  handoffExportTone,
  handoffStatusTone,
  isAmbiguousSubmissionStatus,
  isHandoffTerminal,
  memoryStatusTone,
  mergePaginatedItemsById,
  parseCreateHandoffResponse,
  parseExportHandoffResponse,
  parseGetHandoffResponse,
  parseListArtefactsResponse,
  parseListHandoffsResponse,
  parseListRequestsResponse,
  parseNewlineItems,
  realtimeStatusBadgeTone,
  resolveActiveDetail,
  resolveCursorForFilter,
  resolveSubmissionKey,
  type BoundListCursor,
  type PendingSubmissionKey,
} from "../lib/m4-client-model";
import type { M4ConversationOption } from "../lib/m4-page-context";
import { readApiError, readJsonSafe } from "../lib/shared";
import { useWorkspaceRealtime } from "./use-workspace-realtime";

interface M4HandoffsClientProps {
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly initialHandoffs: readonly HandoffSummaryDto[];
  readonly initialHasMore?: boolean | undefined;
  readonly initialNextCursor?: string | null | undefined;
  readonly initialRequests: readonly RequestSummaryDto[];
  readonly initialArtefacts: readonly ArtefactListItemDto[];
  readonly initialSelectedHandoffId: string | null;
}

type RoleFilter = "any" | "sender" | "recipient";
type StatusFilter =
  | "all"
  | "active"
  | "terminal"
  | "open"
  | "accepted"
  | "needs_clarification"
  | "returned"
  | "completed"
  | "declined"
  | "cancelled";

interface HandoffListFilter {
  readonly role: RoleFilter;
  readonly status: StatusFilter;
}

const INITIAL_HANDOFF_FILTER: HandoffListFilter = {
  role: "any",
  status: "all",
};

function serializeHandoffFilter(filter: HandoffListFilter): string {
  return `${filter.role}:${filter.status}`;
}

function memoryLiveStatusLabel(
  status: "proposed" | "disputed" | "superseded" | "archived",
): string {
  switch (status) {
    case "disputed":
      return "disputed";
    case "superseded":
      return "superseded since";
    case "archived":
      return "archived since";
    case "proposed":
      return "proposed";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function M4HandoffsClient({
  workspaceSlug,
  workspaceName,
  viewerParticipantId,
  canManageWorkspace,
  conversations,
  participants,
  initialHandoffs,
  initialHasMore = false,
  initialNextCursor = null,
  initialRequests,
  initialArtefacts,
  initialSelectedHandoffId,
}: M4HandoffsClientProps): React.JSX.Element {
  const activeConversations = React.useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );
  const eligibleRecipients = React.useMemo(
    () => participants.filter((p) => p.participantId !== viewerParticipantId),
    [participants, viewerParticipantId],
  );
  const [pickerArtefacts, setPickerArtefacts] =
    React.useState<readonly ArtefactListItemDto[]>(initialArtefacts);
  const [pickerRequests, setPickerRequests] =
    React.useState<readonly RequestSummaryDto[]>(initialRequests);
  const [realtimeRevoked, setRealtimeRevoked] = React.useState(false);

  const cleanArtefacts = React.useMemo(
    () =>
      pickerArtefacts.filter(
        (item) =>
          item.revokedAt === null &&
          !item.isRestricted &&
          item.latestVersion !== null &&
          item.latestVersion.revokedAt === null &&
          item.latestVersion.scanStatus === "clean",
      ),
    [pickerArtefacts],
  );

  const [handoffs, setHandoffs] =
    React.useState<readonly HandoffSummaryDto[]>(initialHandoffs);
  const [hasMore, setHasMore] = React.useState<boolean>(initialHasMore);
  const [nextCursorState, setNextCursorState] =
    React.useState<BoundListCursor | null>(
      initialHasMore && initialNextCursor !== null
        ? {
            cursor: initialNextCursor,
            filterKey: serializeHandoffFilter(INITIAL_HANDOFF_FILTER),
          }
        : null,
    );
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [roleFilter, setRoleFilter] = React.useState<RoleFilter>(
    INITIAL_HANDOFF_FILTER.role,
  );
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>(
    INITIAL_HANDOFF_FILTER.status,
  );
  const initialSelection =
    initialSelectedHandoffId ?? initialHandoffs[0]?.id ?? null;
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialSelection,
  );
  const [detail, setDetail] = React.useState<GetHandoffResponseDto | null>(
    null,
  );
  const [detailTab, setDetailTab] = React.useState<
    "overview" | "markdown" | "manifest" | "exports"
  >("overview");
  const [loadingList, setLoadingList] = React.useState(false);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [listError, setListError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState(false);

  const [conversationId, setConversationId] = React.useState<string>(
    activeConversations[0]?.id ?? "",
  );
  const [recipientId, setRecipientId] = React.useState<string>(
    eligibleRecipients[0]?.participantId ?? "",
  );
  const [linkedRequestId, setLinkedRequestId] = React.useState<string>("none");
  const [title, setTitle] = React.useState("");
  const [objective, setObjective] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [expectedResult, setExpectedResult] = React.useState("");
  const [decisionsText, setDecisionsText] = React.useState("");
  const [constraintsText, setConstraintsText] = React.useState("");
  const [selectedArtefactIds, setSelectedArtefactIds] = React.useState<
    readonly string[]
  >([]);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const [transitionNote, setTransitionNote] = React.useState("");
  const [resultSummary, setResultSummary] = React.useState("");

  const requestsForConversation = React.useMemo(
    () => pickerRequests.filter((r) => r.conversationId === conversationId),
    [pickerRequests, conversationId],
  );

  const listGuardRef = React.useRef(
    createFilterListGuard(INITIAL_HANDOFF_FILTER, serializeHandoffFilter),
  );
  const detailGuardRef = React.useRef(
    createSelectionDetailGuard(initialSelection),
  );
  const pickerArtefactsGuardRef = React.useRef(createLatestRequestGuard());
  const pickerRequestsGuardRef = React.useRef(createLatestRequestGuard());
  const pendingCreateRef = React.useRef<PendingSubmissionKey | null>(null);
  const pendingTransitionRef = React.useRef<PendingSubmissionKey | null>(null);
  const pendingExportRef = React.useRef<PendingSubmissionKey | null>(null);

  const selectHandoff = React.useCallback((nextId: string | null): void => {
    if (detailGuardRef.current.currentId() === nextId) return;
    detailGuardRef.current.select(nextId);
    setSelectedId(nextId);
    setDetail(null);
    setActionError(null);
    setActionNotice(null);
    setTransitionNote("");
    setResultSummary("");
  }, []);

  React.useEffect(() => {
    const listGuard = listGuardRef.current;
    const detailGuard = detailGuardRef.current;
    const pickerArtefactsGuard = pickerArtefactsGuardRef.current;
    const pickerRequestsGuard = pickerRequestsGuardRef.current;
    return () => {
      listGuard.abort();
      detailGuard.abort();
      pickerArtefactsGuard.abort();
      pickerRequestsGuard.abort();
    };
  }, []);

  const loadList = React.useCallback(
    async (
      filter: HandoffListFilter,
      boundCursor: BoundListCursor | null = null,
    ): Promise<void> => {
      const guard = listGuardRef.current;
      const started = guard.beginFor(filter);
      if (started === null) return;
      const { seq, signal, filterKey } = started;
      const cursor =
        boundCursor !== null
          ? resolveCursorForFilter(boundCursor, filterKey)
          : null;
      if (boundCursor !== null && cursor === null) return;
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
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/handoffs`,
          window.location.origin,
        );
        url.searchParams.set("role", filter.role);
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
        if (!guard.isCurrentFor(seq, filterKey)) return;
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const raw = await readJsonSafe(res);
        if (!guard.isCurrentFor(seq, filterKey)) return;
        if (!res.ok) {
          setListError(readApiError(raw, "Unable to load handoffs."));
          return;
        }
        const parsed = parseListHandoffsResponse(raw);
        if (parsed === undefined) {
          setListError("Received an invalid handoffs list payload.");
          return;
        }
        setHandoffs((prev) =>
          appending
            ? mergePaginatedItemsById(prev, parsed.handoffs)
            : parsed.handoffs,
        );
        setHasMore(parsed.hasMore);
        setNextCursorState(
          parsed.hasMore && parsed.nextCursor !== null
            ? { cursor: parsed.nextCursor, filterKey }
            : null,
        );
      } catch {
        if (!guard.isCurrentFor(seq, filterKey)) return;
        setListError("Network error while loading handoffs.");
      } finally {
        if (guard.isCurrentFor(seq, filterKey)) {
          if (appending) {
            setLoadingMore(false);
          } else {
            setLoadingList(false);
          }
        }
      }
    },
    [workspaceSlug],
  );

  const applyFilter = React.useCallback(
    (nextFilter: HandoffListFilter): void => {
      listGuardRef.current.setFilter(nextFilter);
      setRoleFilter(nextFilter.role);
      setStatusFilter(nextFilter.status);
      setHasMore(false);
      setNextCursorState(null);
      void loadList(nextFilter);
    },
    [loadList],
  );

  const loadDetail = React.useCallback(
    async (handoffId: string): Promise<void> => {
      const guard = detailGuardRef.current;
      const started = guard.beginFor(handoffId);
      if (started === null) return;
      const { seq, signal } = started;
      setLoadingDetail(true);
      setActionError(null);
      try {
        const res = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/handoffs/${encodeURIComponent(handoffId)}`,
          {
            method: "GET",
            cache: "no-store",
            headers: { accept: "application/json" },
            signal,
          },
        );
        if (!guard.isCurrentFor(seq, handoffId)) return;
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const raw = await readJsonSafe(res);
        if (!guard.isCurrentFor(seq, handoffId)) return;
        if (!res.ok) {
          setActionError(readApiError(raw, "Unable to load handoff details."));
          setDetail(null);
          return;
        }
        const parsed = parseGetHandoffResponse(raw);
        if (parsed === undefined) {
          setActionError("Received an invalid handoff detail payload.");
          return;
        }
        setDetail(parsed);
      } catch {
        if (!guard.isCurrentFor(seq, handoffId)) return;
        setActionError("Network error while loading handoff details.");
      } finally {
        if (guard.isCurrentFor(seq, handoffId)) {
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
      detailGuardRef.current.abort();
      setLoadingDetail(false);
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  const refreshAll = React.useCallback((): void => {
    void loadList(listGuardRef.current.currentFilter());
    const currentId = detailGuardRef.current.currentId();
    if (currentId !== null) {
      void loadDetail(currentId);
    }
  }, [loadList, loadDetail]);

  const refreshPickerArtefacts = React.useCallback(async (): Promise<void> => {
    const guard = pickerArtefactsGuardRef.current;
    const { seq, signal } = guard.begin();
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts?limit=100`,
        {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        },
      );
      if (!guard.isCurrent(seq) || !res.ok) return;
      const raw = await readJsonSafe(res);
      if (!guard.isCurrent(seq)) return;
      const parsed = parseListArtefactsResponse(raw);
      if (parsed !== undefined) {
        setPickerArtefacts(parsed.artefacts);
      }
    } catch {
      return;
    }
  }, [workspaceSlug]);

  const refreshPickerRequests = React.useCallback(async (): Promise<void> => {
    const guard = pickerRequestsGuardRef.current;
    const { seq, signal } = guard.begin();
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/requests?role=any&limit=100`,
        {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        },
      );
      if (!guard.isCurrent(seq) || !res.ok) return;
      const raw = await readJsonSafe(res);
      if (!guard.isCurrent(seq)) return;
      const parsed = parseListRequestsResponse(raw);
      if (parsed !== undefined) {
        setPickerRequests(parsed.requests);
      }
    } catch {
      return;
    }
  }, [workspaceSlug]);

  const handleRealtimeArtefacts = React.useCallback((): void => {
    refreshAll();
    void refreshPickerArtefacts();
  }, [refreshAll, refreshPickerArtefacts]);

  const handleRealtimeRequests = React.useCallback((): void => {
    void refreshPickerRequests();
  }, [refreshPickerRequests]);

  const realtime = useWorkspaceRealtime({
    workspaceSlug,
    enabled: true,
    activeConversationId: null,
    activeThreadRootId: null,
    revisionsMessageId: null,
    onRefreshShell: () => undefined,
    onRefreshRouter: () => undefined,
    onRefreshThread: () => undefined,
    onRefreshRevisions: () => undefined,
    onRefreshRequests: handleRealtimeRequests,
    onRefreshArtefacts: handleRealtimeArtefacts,
    onRefreshHandoffs: refreshAll,
    onRevoked: () => {
      setRealtimeRevoked(true);
    },
    onUnauthorized: () => {
      window.location.assign("/login");
    },
  });

  function toggleArtefactSelection(artefactId: string): void {
    setSelectedArtefactIds((prev) =>
      prev.includes(artefactId)
        ? prev.filter((id) => id !== artefactId)
        : [...prev, artefactId],
    );
  }

  async function handleCreateHandoff(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (creating) return;
    if (conversationId === "" || recipientId === "") {
      setCreateError("Select both a return conversation and a recipient.");
      return;
    }
    if (
      title.trim() === "" ||
      objective.trim() === "" ||
      summary.trim() === "" ||
      expectedResult.trim() === ""
    ) {
      setCreateError(
        "Title, objective, summary, and expected result are required.",
      );
      return;
    }
    setCreating(true);
    setCreateError(null);
    setActionNotice(null);

    const items: {
      readonly itemKind: "artefact_version";
      readonly sourceConversationId: string;
      readonly artefactId: string;
      readonly artefactVersionId: string;
    }[] = [];
    for (const artId of selectedArtefactIds) {
      const found = cleanArtefacts.find((a) => a.id === artId);
      if (found !== undefined && found.latestVersion !== null) {
        items.push({
          itemKind: "artefact_version",
          sourceConversationId: found.conversationId,
          artefactId: found.id,
          artefactVersionId: found.latestVersion.id,
        });
      }
    }

    const payload = {
      conversationId,
      recipientParticipantId: recipientId,
      ...(linkedRequestId !== "none" ? { requestId: linkedRequestId } : {}),
      title: title.trim(),
      objective: objective.trim(),
      summary: summary.trim(),
      expectedResult: expectedResult.trim(),
      decisions: parseNewlineItems(decisionsText),
      constraints: parseNewlineItems(constraintsText),
      items,
    };
    const submission = resolveSubmissionKey(
      pendingCreateRef.current,
      JSON.stringify(payload),
      () => crypto.randomUUID(),
    );
    pendingCreateRef.current = submission;

    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/handoffs`,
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
        setCreateError(readApiError(raw, "Unable to create handoff."));
        return;
      }
      const parsed = parseCreateHandoffResponse(raw);
      if (parsed === undefined) {
        setCreateError("Received an invalid create handoff response.");
        return;
      }
      pendingCreateRef.current = null;
      setTitle("");
      setObjective("");
      setSummary("");
      setExpectedResult("");
      setDecisionsText("");
      setConstraintsText("");
      setSelectedArtefactIds([]);
      if (detailGuardRef.current.matchesSelection(parsed.handoff.id)) {
        void loadDetail(parsed.handoff.id);
      } else {
        selectHandoff(parsed.handoff.id);
      }
      setActionNotice(`Created handoff "${parsed.handoff.title}".`);
      await loadList(listGuardRef.current.currentFilter());
    } catch {
      setCreateError("Network error while creating handoff.");
    } finally {
      setCreating(false);
    }
  }

  async function runTransition(
    targetHandoffId: string,
    action: string,
    extra: Readonly<Record<string, unknown>> = {},
  ): Promise<void> {
    if (
      busyAction ||
      !detailGuardRef.current.matchesSelection(targetHandoffId)
    ) {
      return;
    }
    const submission = resolveSubmissionKey(
      pendingTransitionRef.current,
      JSON.stringify({ targetHandoffId, action, extra }),
      () => crypto.randomUUID(),
    );
    pendingTransitionRef.current = submission;

    setBusyAction(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/handoffs/${encodeURIComponent(targetHandoffId)}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            action,
            idempotencyKey: submission.key,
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
        if (detailGuardRef.current.matchesSelection(targetHandoffId)) {
          setActionError(readApiError(raw, `Unable to execute ${action}.`));
        }
        return;
      }
      pendingTransitionRef.current = null;
      const stillSelected =
        detailGuardRef.current.matchesSelection(targetHandoffId);
      if (stillSelected) {
        setTransitionNote("");
        setResultSummary("");
        setActionNotice(`Handoff action "${action}" recorded.`);
      }
      await Promise.all([
        loadList(listGuardRef.current.currentFilter()),
        stillSelected ? loadDetail(targetHandoffId) : Promise.resolve(),
      ]);
    } catch {
      if (detailGuardRef.current.matchesSelection(targetHandoffId)) {
        setActionError("Network error while updating handoff.");
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleExportZip(targetHandoffId: string): Promise<void> {
    if (
      busyAction ||
      !detailGuardRef.current.matchesSelection(targetHandoffId)
    ) {
      return;
    }
    const submission = resolveSubmissionKey(
      pendingExportRef.current,
      targetHandoffId,
      () => crypto.randomUUID(),
    );
    pendingExportRef.current = submission;

    setBusyAction(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/handoffs/${encodeURIComponent(targetHandoffId)}/export`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ idempotencyKey: submission.key }),
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        if (!isAmbiguousSubmissionStatus(res.status)) {
          pendingExportRef.current = null;
        }
        if (detailGuardRef.current.matchesSelection(targetHandoffId)) {
          setActionError(readApiError(raw, "Unable to request ZIP export."));
        }
        return;
      }
      const parsed = parseExportHandoffResponse(raw);
      if (parsed === undefined) {
        if (detailGuardRef.current.matchesSelection(targetHandoffId)) {
          setActionError("Received an invalid export response.");
        }
        return;
      }
      pendingExportRef.current = null;
      if (detailGuardRef.current.matchesSelection(targetHandoffId)) {
        setDetailTab("exports");
        setActionNotice(`ZIP export queued (${parsed.export.status}).`);
        await loadDetail(targetHandoffId);
      }
    } catch {
      if (detailGuardRef.current.matchesSelection(targetHandoffId)) {
        setActionError("Network error while requesting ZIP export.");
      }
    } finally {
      setBusyAction(false);
    }
  }

  const activeDetail = resolveActiveDetail(
    detail,
    selectedId,
    (d) => d.handoff.id,
  );
  const ho = activeDetail?.handoff ?? null;
  const isSender =
    ho !== null && ho.senderParticipantId === viewerParticipantId;
  const isRecipient =
    ho !== null && ho.recipientParticipantId === viewerParticipantId;
  const recipientActions =
    ho !== null ? getRecipientHandoffActions(ho.status) : null;
  const hoTerminal = ho !== null && isHandoffTerminal(ho.status);

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-edge pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                render={
                  <Link href={`/w/${encodeURIComponent(workspaceSlug)}`} />
                }
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to workspace</span>
              </Button>
              <Badge tone="neutral">{workspaceName}</Badge>
              <Badge
                tone={realtimeStatusBadgeTone(realtime.status, realtimeRevoked)}
                data-testid="m4-realtime-status"
              >
                {realtimeRevoked || realtime.status === "revoked"
                  ? "Revoked"
                  : realtime.status === "connected"
                    ? "Live"
                    : realtime.status}
              </Badge>
            </div>
            <h1 className="text-2xl font-semibold text-ink">Handoffs</h1>
            <p className="text-sm text-ink-muted">
              Assemble portable context bundles, preview HANDOFF.md with live
              redaction, and export deterministic scanned ZIP archives.
            </p>
          </div>
          <nav aria-label="Workflow views" className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              render={
                <Link
                  href={`/w/${encodeURIComponent(workspaceSlug)}/requests`}
                />
              }
            >
              Requests
            </Button>
            <Button
              variant="secondary"
              size="sm"
              render={
                <Link
                  href={`/w/${encodeURIComponent(workspaceSlug)}/artefacts`}
                />
              }
            >
              Artefacts
            </Button>
            <Button
              variant="primary"
              size="sm"
              aria-current="page"
              render={
                <Link
                  href={`/w/${encodeURIComponent(workspaceSlug)}/handoffs`}
                />
              }
            >
              Handoffs
            </Button>
          </nav>
        </header>

        {realtimeRevoked || realtime.status === "revoked" ? (
          <Alert tone="danger" data-testid="m4-revoked-alert">
            <AlertDescription>
              Live updates stopped because your workspace access was revoked.
            </AlertDescription>
          </Alert>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Create handoff</CardTitle>
            <CardDescription>
              Bundle context and clean artefacts for another participant in a
              shared conversation.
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
              onSubmit={(e) => void handleCreateHandoff(e)}
              className="grid gap-4 md:grid-cols-2"
            >
              <div>
                <Select
                  value={conversationId}
                  onValueChange={(value) => {
                    if (typeof value === "string") {
                      setConversationId(value);
                      setLinkedRequestId("none");
                    }
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Return conversation
                  </SelectLabel>
                  <SelectTrigger disabled={creating}>
                    <SelectValue placeholder="Select conversation" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      {activeConversations.map((conv) => (
                        <SelectItem key={conv.id} value={conv.id}>
                          {conv.label}
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Select
                  value={recipientId}
                  onValueChange={(value) => {
                    if (typeof value === "string") setRecipientId(value);
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Recipient
                  </SelectLabel>
                  <SelectTrigger disabled={creating}>
                    <SelectValue placeholder="Select recipient" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      {eligibleRecipients.map((member) => (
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
              </div>

              <div className="md:col-span-2">
                <Select
                  value={linkedRequestId}
                  onValueChange={(value) => {
                    if (typeof value === "string") setLinkedRequestId(value);
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Linked request (optional)
                  </SelectLabel>
                  <SelectTrigger disabled={creating}>
                    <SelectValue placeholder="Standalone handoff" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      <SelectItem value="none">Standalone handoff</SelectItem>
                      {requestsForConversation.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.title} ({r.status})
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>
              </div>

              <Field>
                <FieldLabel htmlFor="handoff-title-input">Title</FieldLabel>
                <Input
                  id="handoff-title-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Release verification handoff"
                  maxLength={200}
                  disabled={creating}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="handoff-expected-input">
                  Expected result
                </FieldLabel>
                <Input
                  id="handoff-expected-input"
                  value={expectedResult}
                  onChange={(e) => setExpectedResult(e.target.value)}
                  placeholder="Signed-off deployment report"
                  disabled={creating}
                />
              </Field>

              <div className="space-y-1.5">
                <Label htmlFor="handoff-objective-input">Objective</Label>
                <Textarea
                  id="handoff-objective-input"
                  rows={2}
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  placeholder="State the handoff goal..."
                  disabled={creating}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="handoff-summary-input">Summary</Label>
                <Textarea
                  id="handoff-summary-input"
                  rows={2}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Summarize current progress and context..."
                  disabled={creating}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="handoff-decisions-input">
                  Decisions (one per line, optional)
                </Label>
                <Textarea
                  id="handoff-decisions-input"
                  rows={2}
                  value={decisionsText}
                  onChange={(e) => setDecisionsText(e.target.value)}
                  disabled={creating}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="handoff-constraints-input">
                  Constraints (one per line, optional)
                </Label>
                <Textarea
                  id="handoff-constraints-input"
                  rows={2}
                  value={constraintsText}
                  onChange={(e) => setConstraintsText(e.target.value)}
                  disabled={creating}
                />
              </div>

              {cleanArtefacts.length > 0 ? (
                <div className="space-y-2 md:col-span-2">
                  <p className="text-sm font-medium text-ink">
                    Attach clean artefacts as evidence
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {cleanArtefacts.map((art) => {
                      const checked = selectedArtefactIds.includes(art.id);
                      return (
                        <div
                          key={art.id}
                          className="flex items-center gap-2 rounded-md border border-edge bg-surface-subtle px-3 py-2"
                        >
                          <Checkbox
                            id={`handoff-art-${art.id}`}
                            checked={checked}
                            onCheckedChange={() =>
                              toggleArtefactSelection(art.id)
                            }
                            disabled={creating}
                          />
                          <Label htmlFor={`handoff-art-${art.id}`}>
                            {art.latestVersion?.filename ?? art.title} (v
                            {art.latestVersionNumber})
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="md:col-span-2">
                <Button type="submit" variant="primary" disabled={creating}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{creating ? "Creating..." : "Create handoff"}</span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-12">
          <section
            aria-label="Workspace handoffs list"
            className="space-y-4 lg:col-span-5"
          >
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>All handoffs ({handoffs.length})</CardTitle>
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
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Select
                      value={roleFilter}
                      onValueChange={(val) => {
                        if (
                          val === "any" ||
                          val === "sender" ||
                          val === "recipient"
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
                          <SelectItem value="sender">Sender</SelectItem>
                          <SelectItem value="recipient">Recipient</SelectItem>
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
                          val === "active" ||
                          val === "terminal" ||
                          val === "open" ||
                          val === "accepted" ||
                          val === "needs_clarification" ||
                          val === "returned" ||
                          val === "completed" ||
                          val === "declined" ||
                          val === "cancelled"
                        ) {
                          applyFilter({
                            role: listGuardRef.current.currentFilter().role,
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
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="terminal">Terminal</SelectItem>
                          <SelectItem value="open">Open</SelectItem>
                          <SelectItem value="accepted">Accepted</SelectItem>
                          <SelectItem value="needs_clarification">
                            Needs clarification
                          </SelectItem>
                          <SelectItem value="returned">Returned</SelectItem>
                          <SelectItem value="completed">Completed</SelectItem>
                          <SelectItem value="declined">Declined</SelectItem>
                          <SelectItem value="cancelled">Cancelled</SelectItem>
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

                {handoffs.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No handoffs match the current filter.
                  </p>
                ) : (
                  <ul className="space-y-2" data-testid="handoffs-list">
                    {handoffs.map((item) => {
                      const active = item.id === selectedId;
                      return (
                        <li key={item.id}>
                          <Button
                            type="button"
                            variant={active ? "primary" : "secondary"}
                            className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left"
                            data-testid="handoff-list-item"
                            data-handoff-id={item.id}
                            onClick={() => selectHandoff(item.id)}
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="truncate font-medium">
                                {item.title}
                              </span>
                              <Badge tone={handoffStatusTone(item.status)}>
                                {item.status}
                              </Badge>
                            </span>
                            <span className="text-xs opacity-80">
                              {item.senderDisplayName ?? "Sender"} -&gt;{" "}
                              {item.recipientDisplayName ?? "Recipient"}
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
                  serializeHandoffFilter({
                    role: roleFilter,
                    status: statusFilter,
                  }),
                ) !== null ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={loadingList || loadingMore}
                    data-testid="load-more-handoffs"
                    onClick={() => {
                      const liveFilter = listGuardRef.current.currentFilter();
                      const liveKey = listGuardRef.current.currentKey();
                      const cursor = resolveCursorForFilter(
                        nextCursorState,
                        liveKey,
                      );
                      if (!loadingList && !loadingMore && cursor !== null) {
                        void loadList(liveFilter, {
                          cursor,
                          filterKey: liveKey,
                        });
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
            aria-label="Selected handoff details"
            className="space-y-4 lg:col-span-7"
          >
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>
                      {ho !== null ? ho.title : "Handoff details"}
                    </CardTitle>
                    {ho !== null ? (
                      <CardDescription>
                        {ho.senderDisplayName ?? ho.senderParticipantId} -&gt;{" "}
                        {ho.recipientDisplayName ?? ho.recipientParticipantId}
                      </CardDescription>
                    ) : null}
                  </div>
                  {ho !== null ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={busyAction}
                      data-testid="export-handoff-zip-button"
                      onClick={() => void handleExportZip(ho.id)}
                    >
                      <Package className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Export ZIP</span>
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {actionError !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{actionError}</AlertDescription>
                  </Alert>
                ) : null}
                {actionNotice !== null ? (
                  <Alert tone="success">
                    <AlertDescription>{actionNotice}</AlertDescription>
                  </Alert>
                ) : null}

                {loadingDetail ? (
                  <p className="text-sm text-ink-muted">Loading handoff...</p>
                ) : ho === null || activeDetail === null ? (
                  <p className="text-sm text-ink-muted">
                    Select a handoff to view live-evaluated evidence, preview
                    HANDOFF.md, or export a deterministic ZIP bundle.
                  </p>
                ) : (
                  <div className="space-y-4" data-testid="handoff-detail">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={handoffStatusTone(ho.status)}
                        data-testid="handoff-detail-status"
                      >
                        {ho.status}
                      </Badge>
                      <Badge tone="neutral">
                        {activeDetail.manifest.schemaVersion}
                      </Badge>
                      {activeDetail.manifest.redactedItemCount > 0 ? (
                        <Badge
                          tone="warning"
                          data-testid="redacted-count-badge"
                        >
                          {activeDetail.manifest.redactedItemCount} redacted
                        </Badge>
                      ) : null}
                    </div>

                    <Tabs
                      value={detailTab}
                      onValueChange={(val) => {
                        if (
                          val === "overview" ||
                          val === "markdown" ||
                          val === "manifest" ||
                          val === "exports"
                        ) {
                          setDetailTab(val);
                        }
                      }}
                    >
                      <TabsList aria-label="Handoff sections">
                        <TabsTab value="overview">Overview</TabsTab>
                        <TabsTab value="markdown">HANDOFF.md</TabsTab>
                        <TabsTab value="manifest">Manifest JSON</TabsTab>
                        <TabsTab value="exports">
                          ZIP Exports ({activeDetail.exports.length})
                        </TabsTab>
                      </TabsList>

                      <TabsPanel value="overview" className="mt-4 space-y-4">
                        <dl className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-sm">
                          <div>
                            <dt className="text-xs font-semibold uppercase text-ink-muted">
                              Objective
                            </dt>
                            <dd className="mt-0.5 whitespace-pre-wrap text-ink">
                              {ho.objective}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs font-semibold uppercase text-ink-muted">
                              Summary
                            </dt>
                            <dd className="mt-0.5 whitespace-pre-wrap text-ink">
                              {ho.summary}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs font-semibold uppercase text-ink-muted">
                              Expected result
                            </dt>
                            <dd className="mt-0.5 whitespace-pre-wrap text-ink">
                              {ho.expectedResult}
                            </dd>
                          </div>
                          {ho.resultSummary !== null ? (
                            <div>
                              <dt className="text-xs font-semibold uppercase text-ink-muted">
                                Returned result
                              </dt>
                              <dd className="mt-0.5 whitespace-pre-wrap text-ink">
                                {ho.resultSummary}
                              </dd>
                            </div>
                          ) : null}
                        </dl>

                        <div className="space-y-2">
                          <h2 className="text-sm font-semibold text-ink">
                            Evidence items ({activeDetail.items.length})
                          </h2>
                          {activeDetail.items.length === 0 ? (
                            <p className="text-xs text-ink-muted">
                              No bundled evidence items.
                            </p>
                          ) : (
                            <ol className="space-y-2">
                              {activeDetail.items.map((item) =>
                                item.redacted ? (
                                  <li
                                    key={item.itemId}
                                    data-testid="redacted-evidence-item"
                                    data-redaction-reason={item.reason}
                                    className="rounded-lg border border-edge bg-surface-subtle p-3 text-xs"
                                  >
                                    <Badge tone="warning">
                                      Redacted · {item.reason}
                                    </Badge>
                                    <p className="mt-1 text-ink-muted">
                                      Item #{item.position + 1} ({item.itemKind}
                                      ) is hidden under live visibility rules.
                                    </p>
                                  </li>
                                ) : item.itemKind === "message" ? (
                                  <li
                                    key={item.itemId}
                                    data-testid="evidence-message-item"
                                    className="rounded-lg border border-edge p-3 text-xs"
                                  >
                                    <div className="flex items-center justify-between text-ink-muted">
                                      <span>
                                        Message #{item.sequence} by{" "}
                                        {item.senderDisplayName}
                                      </span>
                                      <span>
                                        {formatUtcDateTime(item.postedAt)} UTC
                                      </span>
                                    </div>
                                    <p className="mt-1 whitespace-pre-wrap text-ink">
                                      {item.blocks
                                        .filter((b) => b.type === "text")
                                        .map((b) => b.text)
                                        .join("\n")}
                                    </p>
                                  </li>
                                ) : (
                                  <li
                                    key={item.itemId}
                                    data-testid="evidence-artefact-item"
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge p-3 text-xs"
                                  >
                                    <div>
                                      <p className="font-medium text-ink">
                                        {item.filename} (v{item.versionNumber})
                                      </p>
                                      <p className="text-ink-muted">
                                        {item.detectedMimeType} ·{" "}
                                        {formatByteSize(item.sizeBytes)}
                                      </p>
                                    </div>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      className="h-7 px-2 text-xs"
                                      render={
                                        <a
                                          href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(item.artefactId)}/download?version=${item.versionNumber}`}
                                          download={item.filename}
                                        />
                                      }
                                    >
                                      <Download
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Download</span>
                                    </Button>
                                  </li>
                                ),
                              )}
                            </ol>
                          )}
                        </div>

                        <section
                          aria-labelledby="handoff-memories-heading"
                          className="space-y-2"
                        >
                          <h2
                            id="handoff-memories-heading"
                            className="text-sm font-semibold text-ink"
                          >
                            Memories (
                            {(activeDetail.manifest.memories ?? []).length})
                          </h2>
                          {(activeDetail.manifest.memories ?? []).length ===
                          0 ? (
                            <p className="text-xs text-ink-muted">
                              No pinned memories.
                            </p>
                          ) : (
                            <ol className="space-y-2">
                              {(activeDetail.manifest.memories ?? []).map(
                                (mem) =>
                                  mem.redacted ? (
                                    <li
                                      key={mem.memoryItemId}
                                      data-testid="redacted-memory-item"
                                      data-redaction-reason={mem.reason}
                                      className="rounded-lg border border-edge bg-surface-subtle p-3 text-xs"
                                    >
                                      <Badge tone="warning">
                                        Redacted · {mem.reason}
                                      </Badge>
                                      <p className="mt-1 text-ink-muted">
                                        Memory #{mem.position} is hidden under
                                        live visibility rules.
                                      </p>
                                    </li>
                                  ) : (
                                    <li
                                      key={mem.memoryItemId}
                                      data-testid="pinned-memory-item"
                                      className="rounded-lg border border-edge p-3 text-xs"
                                    >
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <Badge tone="neutral">{mem.kind}</Badge>
                                        <span className="font-medium text-ink">
                                          {mem.title}
                                        </span>
                                        <span className="text-ink-muted">
                                          {mem.scope} · v{mem.version}
                                        </span>
                                        {mem.currentStatus !== "active" ? (
                                          <Badge
                                            tone={memoryStatusTone(
                                              mem.currentStatus,
                                            )}
                                          >
                                            {memoryLiveStatusLabel(
                                              mem.currentStatus,
                                            )}
                                          </Badge>
                                        ) : null}
                                      </div>
                                      {mem.summary !== null ? (
                                        <p className="mt-1 whitespace-pre-wrap text-ink-muted">
                                          {mem.summary}
                                        </p>
                                      ) : null}
                                      {mem.note !== null ? (
                                        <p className="mt-1 whitespace-pre-wrap text-ink-muted">
                                          Note: {mem.note}
                                        </p>
                                      ) : null}
                                    </li>
                                  ),
                              )}
                            </ol>
                          )}
                        </section>

                        {!hoTerminal ? (
                          <div className="space-y-3 rounded-lg border border-edge p-3">
                            <h2 className="text-sm font-semibold text-ink">
                              Transitions
                            </h2>
                            <div className="space-y-1.5">
                              <Label htmlFor="handoff-note-input">
                                Note or clarification message
                              </Label>
                              <Input
                                id="handoff-note-input"
                                value={transitionNote}
                                onChange={(e) =>
                                  setTransitionNote(e.target.value)
                                }
                                placeholder="Optional note or required clarification..."
                                disabled={busyAction}
                              />
                            </div>

                            {isRecipient &&
                            recipientActions !== null &&
                            recipientActions.canReturnResult ? (
                              <div className="space-y-1.5">
                                <Label htmlFor="handoff-result-input">
                                  Result summary
                                </Label>
                                <Textarea
                                  id="handoff-result-input"
                                  rows={2}
                                  value={resultSummary}
                                  onChange={(e) =>
                                    setResultSummary(e.target.value)
                                  }
                                  placeholder="Summarize the returned work..."
                                  disabled={busyAction}
                                />
                              </div>
                            ) : null}

                            <div className="flex flex-wrap gap-2">
                              {isRecipient &&
                              recipientActions !== null &&
                              recipientActions.canAccept ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
                                      "accept",
                                      transitionNote.trim() !== ""
                                        ? { note: transitionNote.trim() }
                                        : {},
                                    )
                                  }
                                >
                                  Accept
                                </Button>
                              ) : null}

                              {isRecipient &&
                              recipientActions !== null &&
                              recipientActions.canReturnResult ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={
                                    busyAction || resultSummary.trim() === ""
                                  }
                                  onClick={() =>
                                    void runTransition(ho.id, "return_result", {
                                      resultSummary: resultSummary.trim(),
                                      ...(transitionNote.trim() !== ""
                                        ? { note: transitionNote.trim() }
                                        : {}),
                                    })
                                  }
                                >
                                  Return result
                                </Button>
                              ) : null}

                              {isRecipient &&
                              recipientActions !== null &&
                              recipientActions.canAskClarification ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={
                                    busyAction || transitionNote.trim() === ""
                                  }
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
                                      "ask_clarification",
                                      {
                                        note: transitionNote.trim(),
                                      },
                                    )
                                  }
                                >
                                  Ask clarification
                                </Button>
                              ) : null}

                              {isRecipient &&
                              recipientActions !== null &&
                              recipientActions.canDecline ? (
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
                                      "decline",
                                      transitionNote.trim() !== ""
                                        ? { note: transitionNote.trim() }
                                        : {},
                                    )
                                  }
                                >
                                  Decline
                                </Button>
                              ) : null}

                              {isSender &&
                              ho.status === "needs_clarification" ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={
                                    busyAction || transitionNote.trim() === ""
                                  }
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
                                      "provide_clarification",
                                      {
                                        note: transitionNote.trim(),
                                      },
                                    )
                                  }
                                >
                                  Provide clarification
                                </Button>
                              ) : null}

                              {isSender && ho.status === "returned" ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
                                      "complete",
                                      transitionNote.trim() !== ""
                                        ? { note: transitionNote.trim() }
                                        : {},
                                    )
                                  }
                                >
                                  Complete
                                </Button>
                              ) : null}

                              {isSender ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
                                      "cancel",
                                      transitionNote.trim() !== ""
                                        ? { note: transitionNote.trim() }
                                        : {},
                                    )
                                  }
                                >
                                  Cancel handoff
                                </Button>
                              ) : null}

                              {canManageWorkspace && !isSender ? (
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  disabled={busyAction}
                                  onClick={() =>
                                    void runTransition(
                                      ho.id,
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
                      </TabsPanel>

                      <TabsPanel value="markdown" className="mt-4">
                        <pre
                          data-testid="handoff-markdown-preview"
                          className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs text-ink"
                        >
                          {activeDetail.markdown}
                        </pre>
                      </TabsPanel>

                      <TabsPanel value="manifest" className="mt-4">
                        <pre
                          data-testid="handoff-manifest-preview"
                          className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs text-ink"
                        >
                          {JSON.stringify(activeDetail.manifest, null, 2)}
                        </pre>
                      </TabsPanel>

                      <TabsPanel value="exports" className="mt-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-ink-muted">
                            Exports are scoped strictly to the requester and
                            scanned before download.
                          </p>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              void loadDetail(ho.id);
                            }}
                          >
                            <RefreshCw
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Refresh exports</span>
                          </Button>
                        </div>

                        {activeDetail.exports.length === 0 ? (
                          <p className="text-sm text-ink-muted">
                            No ZIP exports requested yet. Click &ldquo;Export
                            ZIP&rdquo; above to build a deterministic archive.
                          </p>
                        ) : (
                          <ol
                            className="space-y-2"
                            data-testid="handoff-exports-list"
                          >
                            {activeDetail.exports.map((exp) => {
                              const downloadable =
                                exp.status === "ready" &&
                                exp.artefactId !== null &&
                                exp.artefactScanStatus === "clean";
                              return (
                                <li
                                  key={exp.id}
                                  data-testid="handoff-export-item"
                                  data-export-id={exp.id}
                                  data-export-status={exp.status}
                                  data-scan-status={
                                    exp.artefactScanStatus ?? "none"
                                  }
                                  className="space-y-2 rounded-lg border border-edge p-3 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono text-ink">
                                      Export {exp.id.slice(0, 8)}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <Badge
                                        tone={handoffExportTone(exp.status)}
                                      >
                                        {exp.status}
                                      </Badge>
                                      {exp.artefactScanStatus !== null ? (
                                        <Badge
                                          tone={artefactScanTone(
                                            exp.artefactScanStatus,
                                            false,
                                          )}
                                        >
                                          scan: {exp.artefactScanStatus}
                                        </Badge>
                                      ) : null}
                                    </div>
                                  </div>
                                  <p className="text-ink-muted">
                                    {exp.archiveSizeBytes !== null
                                      ? `${formatByteSize(exp.archiveSizeBytes)} · `
                                      : ""}
                                    Redacted items: {exp.redactedItemCount}
                                    {exp.archiveSha256 !== null
                                      ? ` · SHA-256: ${exp.archiveSha256.slice(0, 16)}...`
                                      : ""}
                                  </p>
                                  {exp.errorReason !== null ? (
                                    <p className="text-danger">
                                      Error: {exp.errorReason}
                                    </p>
                                  ) : null}
                                  {downloadable && exp.artefactId !== null ? (
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      className="h-7 px-2.5 text-xs"
                                      data-testid="download-handoff-zip-link"
                                      render={
                                        <a
                                          href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(exp.artefactId)}/download`}
                                          download={`handoff-${ho.id.slice(0, 8)}.zip`}
                                        />
                                      }
                                    >
                                      <Download
                                        className="h-3.5 w-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Download ZIP</span>
                                    </Button>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ol>
                        )}
                      </TabsPanel>
                    </Tabs>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </main>
  );
}
