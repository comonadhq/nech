"use client";

import type {
  ArtefactListItemDto,
  GetArtefactResponseDto,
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
import {
  ArrowLeft,
  Download,
  RefreshCw,
  ShieldOff,
  Upload,
} from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  artefactScanTone,
  createFilterListGuard,
  createSelectionDetailGuard,
  formatByteSize,
  formatUtcDateTime,
  isAmbiguousSubmissionStatus,
  mergePaginatedItemsById,
  parseGetArtefactResponse,
  parseListArtefactsResponse,
  parsePublishArtefactResponse,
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

interface M4ArtefactsClientProps {
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly initialArtefacts: readonly ArtefactListItemDto[];
  readonly initialHasMore?: boolean | undefined;
  readonly initialNextCursor?: string | null | undefined;
  readonly initialSelectedArtefactId: string | null;
}

interface ArtefactListFilter {
  readonly conversationId: string;
  readonly includeRevoked: boolean;
}

const INITIAL_ARTEFACT_FILTER: ArtefactListFilter = {
  conversationId: "all",
  includeRevoked: false,
};

function serializeArtefactFilter(filter: ArtefactListFilter): string {
  return `${filter.conversationId}:${filter.includeRevoked ? "1" : "0"}`;
}

export function M4ArtefactsClient({
  workspaceSlug,
  workspaceName,
  viewerParticipantId,
  canManageWorkspace,
  conversations,
  initialArtefacts,
  initialHasMore = false,
  initialNextCursor = null,
  initialSelectedArtefactId,
}: M4ArtefactsClientProps): React.JSX.Element {
  const activeConversations = React.useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );

  const [artefacts, setArtefacts] =
    React.useState<readonly ArtefactListItemDto[]>(initialArtefacts);
  const [hasMore, setHasMore] = React.useState<boolean>(initialHasMore);
  const [nextCursorState, setNextCursorState] =
    React.useState<BoundListCursor | null>(
      initialHasMore && initialNextCursor !== null
        ? {
            cursor: initialNextCursor,
            filterKey: serializeArtefactFilter(INITIAL_ARTEFACT_FILTER),
          }
        : null,
    );
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [conversationFilter, setConversationFilter] = React.useState<string>(
    INITIAL_ARTEFACT_FILTER.conversationId,
  );
  const [includeRevoked, setIncludeRevoked] = React.useState(
    INITIAL_ARTEFACT_FILTER.includeRevoked,
  );
  const initialSelection =
    initialSelectedArtefactId ?? initialArtefacts[0]?.id ?? null;
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialSelection,
  );
  const [detail, setDetail] = React.useState<GetArtefactResponseDto | null>(
    null,
  );
  const [loadingList, setLoadingList] = React.useState(false);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [listError, setListError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState(false);

  const [uploadConversationId, setUploadConversationId] =
    React.useState<string>(activeConversations[0]?.id ?? "");
  const [uploadTitle, setUploadTitle] = React.useState("");
  const [uploadDescription, setUploadDescription] = React.useState("");
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = React.useState(0);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [revokeReason, setRevokeReason] = React.useState("");
  const [realtimeRevoked, setRealtimeRevoked] = React.useState(false);

  const listGuardRef = React.useRef(
    createFilterListGuard(INITIAL_ARTEFACT_FILTER, serializeArtefactFilter),
  );
  const detailGuardRef = React.useRef(
    createSelectionDetailGuard(initialSelection),
  );
  const pendingUploadRef = React.useRef<PendingSubmissionKey | null>(null);

  const selectArtefact = React.useCallback((nextId: string | null): void => {
    if (detailGuardRef.current.currentId() === nextId) return;
    detailGuardRef.current.select(nextId);
    setSelectedId(nextId);
    setDetail(null);
    setActionError(null);
    setActionNotice(null);
    setRevokeReason("");
  }, []);

  React.useEffect(() => {
    const listGuard = listGuardRef.current;
    const detailGuard = detailGuardRef.current;
    return () => {
      listGuard.abort();
      detailGuard.abort();
    };
  }, []);

  const loadList = React.useCallback(
    async (
      filter: ArtefactListFilter,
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
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts`,
          window.location.origin,
        );
        if (filter.conversationId !== "all") {
          url.searchParams.set("conversationId", filter.conversationId);
        }
        if (filter.includeRevoked) {
          url.searchParams.set("includeRevoked", "true");
        }
        if (cursor !== null) {
          url.searchParams.set("cursor", cursor);
        }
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
          setListError(readApiError(raw, "Unable to load artefacts."));
          return;
        }
        const parsed = parseListArtefactsResponse(raw);
        if (parsed === undefined) {
          setListError("Received an invalid artefacts list payload.");
          return;
        }
        setArtefacts((prev) =>
          appending
            ? mergePaginatedItemsById(prev, parsed.artefacts)
            : parsed.artefacts,
        );
        setHasMore(parsed.hasMore);
        setNextCursorState(
          parsed.hasMore && parsed.nextCursor !== null
            ? { cursor: parsed.nextCursor, filterKey }
            : null,
        );
      } catch {
        if (!guard.isCurrentFor(seq, filterKey)) return;
        setListError("Network error while loading artefacts.");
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
    (nextFilter: ArtefactListFilter): void => {
      listGuardRef.current.setFilter(nextFilter);
      setConversationFilter(nextFilter.conversationId);
      setIncludeRevoked(nextFilter.includeRevoked);
      setHasMore(false);
      setNextCursorState(null);
      void loadList(nextFilter);
    },
    [loadList],
  );

  const loadDetail = React.useCallback(
    async (artefactId: string): Promise<void> => {
      const guard = detailGuardRef.current;
      const started = guard.beginFor(artefactId);
      if (started === null) return;
      const { seq, signal } = started;
      setLoadingDetail(true);
      setActionError(null);
      try {
        const url = new URL(
          `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(artefactId)}`,
          window.location.origin,
        );
        url.searchParams.set("includeContent", "true");
        const res = await fetch(url.toString(), {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal,
        });
        if (!guard.isCurrentFor(seq, artefactId)) return;
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const raw = await readJsonSafe(res);
        if (!guard.isCurrentFor(seq, artefactId)) return;
        if (!res.ok) {
          setActionError(readApiError(raw, "Unable to load artefact details."));
          setDetail(null);
          return;
        }
        const parsed = parseGetArtefactResponse(raw);
        if (parsed === undefined) {
          setActionError("Received an invalid artefact detail payload.");
          return;
        }
        setDetail(parsed);
      } catch {
        if (!guard.isCurrentFor(seq, artefactId)) return;
        setActionError("Network error while loading artefact details.");
      } finally {
        if (guard.isCurrentFor(seq, artefactId)) {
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
    onRefreshArtefacts: refreshAll,
    onRevoked: () => {
      setRealtimeRevoked(true);
    },
    onUnauthorized: () => {
      window.location.assign("/login");
    },
  });

  async function handleUpload(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (uploading) return;
    if (uploadConversationId === "") {
      setUploadError("Select a conversation before uploading.");
      return;
    }
    if (selectedFile === null) {
      setUploadError("Choose a file to upload.");
      return;
    }
    const uploadSignature = JSON.stringify({
      conversationId: uploadConversationId,
      title: uploadTitle.trim(),
      description: uploadDescription.trim(),
      fileName: selectedFile.name,
      fileSize: selectedFile.size,
      fileType: selectedFile.type,
      fileLastModified: selectedFile.lastModified,
    });
    const submission = resolveSubmissionKey(
      pendingUploadRef.current,
      uploadSignature,
      () => crypto.randomUUID(),
    );
    pendingUploadRef.current = submission;

    setUploading(true);
    setUploadError(null);
    setActionNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("conversationId", uploadConversationId);
      formData.append("idempotencyKey", submission.key);
      if (uploadTitle.trim() !== "") {
        formData.append("title", uploadTitle.trim());
      }
      if (uploadDescription.trim() !== "") {
        formData.append("description", uploadDescription.trim());
      }
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts`,
        {
          method: "POST",
          headers: { accept: "application/json" },
          body: formData,
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        if (!isAmbiguousSubmissionStatus(res.status)) {
          pendingUploadRef.current = null;
        }
        setUploadError(readApiError(raw, "Unable to upload artefact."));
        return;
      }
      const parsed = parsePublishArtefactResponse(raw);
      if (parsed === undefined) {
        setUploadError("Received an invalid upload response.");
        return;
      }
      pendingUploadRef.current = null;
      setUploadTitle("");
      setUploadDescription("");
      setSelectedFile(null);
      setFileInputKey((k) => k + 1);
      if (detailGuardRef.current.matchesSelection(parsed.artefact.id)) {
        void loadDetail(parsed.artefact.id);
      } else {
        selectArtefact(parsed.artefact.id);
      }
      setActionNotice(
        `Uploaded "${parsed.version.filename}" (v${parsed.version.versionNumber}, scan: ${parsed.version.scanStatus}).`,
      );
      await loadList(listGuardRef.current.currentFilter());
    } catch {
      setUploadError("Network error while uploading artefact.");
    } finally {
      setUploading(false);
    }
  }

  async function handleRevoke(
    targetArtefactId: string,
    action: "revoke" | "admin_revoke",
    versionNumber?: number,
  ): Promise<void> {
    if (
      busyAction ||
      !detailGuardRef.current.matchesSelection(targetArtefactId)
    ) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(targetArtefactId)}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            action,
            ...(versionNumber !== undefined ? { versionNumber } : {}),
            ...(revokeReason.trim() !== ""
              ? { reason: revokeReason.trim() }
              : {}),
          }),
        },
      );
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      const raw = await readJsonSafe(res);
      if (!res.ok) {
        if (detailGuardRef.current.matchesSelection(targetArtefactId)) {
          setActionError(readApiError(raw, "Unable to revoke artefact."));
        }
        return;
      }
      const stillSelected =
        detailGuardRef.current.matchesSelection(targetArtefactId);
      if (stillSelected) {
        setRevokeReason("");
        setActionNotice(
          versionNumber !== undefined
            ? `Revoked version v${versionNumber}.`
            : "Revoked artefact.",
        );
      }
      await Promise.all([
        loadList(listGuardRef.current.currentFilter()),
        stillSelected ? loadDetail(targetArtefactId) : Promise.resolve(),
      ]);
    } catch {
      if (detailGuardRef.current.matchesSelection(targetArtefactId)) {
        setActionError("Network error while revoking artefact.");
      }
    } finally {
      setBusyAction(false);
    }
  }

  const activeDetail = resolveActiveDetail(
    detail,
    selectedId,
    (d) => d.artefact.id,
  );
  const art = activeDetail?.artefact ?? null;
  const isAuthor =
    art !== null && art.createdByParticipantId === viewerParticipantId;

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
            <h1 className="text-2xl font-semibold text-ink">Artefacts</h1>
            <p className="text-sm text-ink-muted">
              Upload private files (up to 25 MiB), monitor malware scan status,
              inspect SHA-256 provenance, and download clean attachments.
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
              variant="primary"
              size="sm"
              aria-current="page"
              render={
                <Link
                  href={`/w/${encodeURIComponent(workspaceSlug)}/artefacts`}
                />
              }
            >
              Artefacts
            </Button>
            <Button
              variant="secondary"
              size="sm"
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
            <CardTitle>Upload artefact</CardTitle>
            <CardDescription>
              Files upload to private Storage and remain blocked until scanned
              clean.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {uploadError !== null ? (
              <div className="mb-4">
                <Alert tone="danger">
                  <AlertDescription>{uploadError}</AlertDescription>
                </Alert>
              </div>
            ) : null}
            <form
              onSubmit={(e) => void handleUpload(e)}
              className="grid gap-4 md:grid-cols-2"
            >
              <div>
                <Select
                  value={uploadConversationId}
                  onValueChange={(value) => {
                    if (typeof value === "string")
                      setUploadConversationId(value);
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Conversation
                  </SelectLabel>
                  <SelectTrigger disabled={uploading}>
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

              <Field>
                <FieldLabel htmlFor="artefact-file-input">File</FieldLabel>
                <Input
                  key={fileInputKey}
                  id="artefact-file-input"
                  type="file"
                  disabled={uploading}
                  onChange={(e) => {
                    const nextFile = e.target.files?.[0] ?? null;
                    setSelectedFile(nextFile);
                  }}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="artefact-title-input">
                  Title (optional)
                </FieldLabel>
                <Input
                  id="artefact-title-input"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Release checklist report"
                  maxLength={200}
                  disabled={uploading}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="artefact-description-input">
                  Description (optional)
                </FieldLabel>
                <Textarea
                  id="artefact-description-input"
                  rows={2}
                  value={uploadDescription}
                  onChange={(e) => setUploadDescription(e.target.value)}
                  placeholder="Optional summary of file contents..."
                  disabled={uploading}
                />
              </Field>

              <div className="md:col-span-2">
                <Button type="submit" variant="primary" disabled={uploading}>
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>{uploading ? "Uploading..." : "Upload artefact"}</span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-12">
          <section
            aria-label="Workspace artefacts list"
            className="space-y-4 lg:col-span-5"
          >
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>All artefacts ({artefacts.length})</CardTitle>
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
                <div className="space-y-3">
                  <div>
                    <Select
                      value={conversationFilter}
                      onValueChange={(val) => {
                        if (typeof val === "string") {
                          applyFilter({
                            conversationId: val,
                            includeRevoked:
                              listGuardRef.current.currentFilter()
                                .includeRevoked,
                          });
                        }
                      }}
                    >
                      <SelectLabel className="mb-1 block text-xs font-medium text-ink">
                        Conversation filter
                      </SelectLabel>
                      <SelectTrigger>
                        <SelectValue placeholder="All conversations" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectList>
                          <SelectItem value="all">All conversations</SelectItem>
                          {conversations.map((conv) => (
                            <SelectItem key={conv.id} value={conv.id}>
                              {conv.label}
                            </SelectItem>
                          ))}
                        </SelectList>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="artefacts-include-revoked"
                      checked={includeRevoked}
                      onCheckedChange={(checked) => {
                        const next = checked === true;
                        applyFilter({
                          conversationId:
                            listGuardRef.current.currentFilter().conversationId,
                          includeRevoked: next,
                        });
                      }}
                    />
                    <Label htmlFor="artefacts-include-revoked">
                      Include revoked artefacts
                    </Label>
                  </div>
                </div>

                {listError !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{listError}</AlertDescription>
                  </Alert>
                ) : null}

                {artefacts.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No artefacts match the current filter.
                  </p>
                ) : (
                  <ul className="space-y-2" data-testid="artefacts-list">
                    {artefacts.map((item) => {
                      const active = item.id === selectedId;
                      const scanStatus =
                        item.latestVersion?.scanStatus ?? "pending";
                      const isRevoked =
                        item.revokedAt !== null ||
                        item.latestVersion?.revokedAt !== null;
                      return (
                        <li key={item.id}>
                          <Button
                            type="button"
                            variant={active ? "primary" : "secondary"}
                            className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left"
                            data-testid="artefact-list-item"
                            data-artefact-id={item.id}
                            onClick={() => selectArtefact(item.id)}
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="truncate font-medium">
                                {item.title}
                              </span>
                              <Badge
                                tone={artefactScanTone(scanStatus, isRevoked)}
                              >
                                {isRevoked ? "revoked" : scanStatus}
                              </Badge>
                            </span>
                            {item.latestVersion !== null ? (
                              <span className="text-xs opacity-80">
                                {item.latestVersion.filename} · v
                                {item.latestVersion.versionNumber} ·{" "}
                                {formatByteSize(item.latestVersion.sizeBytes)}
                              </span>
                            ) : null}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {hasMore &&
                resolveCursorForFilter(
                  nextCursorState,
                  serializeArtefactFilter({
                    conversationId: conversationFilter,
                    includeRevoked,
                  }),
                ) !== null ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    disabled={loadingList || loadingMore}
                    data-testid="load-more-artefacts"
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
            aria-label="Selected artefact details"
            className="space-y-4 lg:col-span-7"
          >
            <Card>
              <CardHeader>
                <CardTitle>
                  {art !== null ? art.title : "Artefact details"}
                </CardTitle>
                {art !== null && art.description !== null ? (
                  <CardDescription>{art.description}</CardDescription>
                ) : null}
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
                  <p className="text-sm text-ink-muted">Loading artefact...</p>
                ) : art === null || activeDetail === null ? (
                  <p className="text-sm text-ink-muted">
                    Select an artefact to inspect versions, scan status, inline
                    preview, and download links.
                  </p>
                ) : (
                  <div className="space-y-4" data-testid="artefact-detail">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={art.revokedAt !== null ? "danger" : "neutral"}
                        data-testid="artefact-revoked-badge"
                      >
                        {art.revokedAt !== null
                          ? "Revoked"
                          : `Latest v${art.latestVersionNumber}`}
                      </Badge>
                      <span className="text-xs text-ink-muted">
                        Created {formatUtcDateTime(art.createdAt)} UTC
                      </span>
                    </div>

                    {activeDetail.content !== null ? (
                      <div
                        className="space-y-1.5"
                        data-testid="artefact-inline-preview"
                      >
                        <h2 className="text-sm font-semibold text-ink">
                          Inline UTF-8 preview (v
                          {activeDetail.contentVersionNumber})
                          {activeDetail.contentTruncated ? " · truncated" : ""}
                        </h2>
                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs text-ink">
                          {activeDetail.content}
                        </pre>
                      </div>
                    ) : activeDetail.previewUnavailableReason !== null ? (
                      <p
                        className="text-xs text-ink-muted"
                        data-testid="artefact-preview-unavailable"
                      >
                        Inline preview unavailable:{" "}
                        {activeDetail.previewUnavailableReason}
                      </p>
                    ) : null}

                    <div className="space-y-2">
                      <h2 className="text-sm font-semibold text-ink">
                        Versions ({activeDetail.versions.length})
                      </h2>
                      <ol className="space-y-2">
                        {activeDetail.versions.map((ver) => {
                          const verRevoked =
                            art.revokedAt !== null || ver.revokedAt !== null;
                          const canDownload =
                            !verRevoked && ver.scanStatus === "clean";
                          return (
                            <li
                              key={ver.id}
                              data-testid="artefact-version-item"
                              data-version-number={ver.versionNumber}
                              data-scan-status={ver.scanStatus}
                              className="space-y-2 rounded-lg border border-edge p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-ink">
                                  v{ver.versionNumber} · {ver.filename}
                                </span>
                                <Badge
                                  tone={artefactScanTone(
                                    ver.scanStatus,
                                    verRevoked,
                                  )}
                                  data-testid="artefact-version-status"
                                >
                                  {verRevoked ? "revoked" : ver.scanStatus}
                                </Badge>
                              </div>
                              <p className="text-ink-muted">
                                {ver.detectedMimeType} ·{" "}
                                {formatByteSize(ver.sizeBytes)} · SHA-256:{" "}
                                <span className="font-mono">
                                  {ver.sha256.slice(0, 16)}...
                                </span>
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {canDownload ? (
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    className="h-7 px-2.5 text-xs"
                                    data-testid="artefact-download-link"
                                    render={
                                      <a
                                        href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(art.id)}/download?version=${ver.versionNumber}`}
                                        download={ver.filename}
                                      />
                                    }
                                  >
                                    <Download
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Download</span>
                                  </Button>
                                ) : null}
                                {!verRevoked &&
                                (isAuthor || canManageWorkspace) ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    className="h-7 px-2.5 text-xs"
                                    disabled={busyAction}
                                    onClick={() =>
                                      void handleRevoke(
                                        art.id,
                                        isAuthor ? "revoke" : "admin_revoke",
                                        ver.versionNumber,
                                      )
                                    }
                                  >
                                    <ShieldOff
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Revoke v{ver.versionNumber}</span>
                                  </Button>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </div>

                    {art.revokedAt === null &&
                    (isAuthor || canManageWorkspace) ? (
                      <div className="space-y-2 rounded-lg border border-edge p-3">
                        <h2 className="text-sm font-semibold text-ink">
                          Revoke artefact
                        </h2>
                        <Field>
                          <FieldLabel htmlFor="artefact-revoke-reason">
                            Reason (optional)
                          </FieldLabel>
                          <Input
                            id="artefact-revoke-reason"
                            value={revokeReason}
                            onChange={(e) => setRevokeReason(e.target.value)}
                            placeholder="Superseded or sensitive content"
                            disabled={busyAction}
                          />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                          {isAuthor ? (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={busyAction}
                              onClick={() =>
                                void handleRevoke(art.id, "revoke")
                              }
                            >
                              <ShieldOff
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <span>Revoke artefact</span>
                            </Button>
                          ) : null}
                          {canManageWorkspace && !isAuthor ? (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={busyAction}
                              onClick={() =>
                                void handleRevoke(art.id, "admin_revoke")
                              }
                            >
                              <ShieldOff
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <span>Admin revoke artefact</span>
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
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
