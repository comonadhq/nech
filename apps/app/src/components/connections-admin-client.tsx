"use client";
import { useRouter } from "next/navigation";
import { HeldWakesPanel } from "./held-wakes-panel";
import { formatUtcDateTime, readJsonSafe } from "../lib/shared";

import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
  DeliverySummaryDto,
  SigningSecretMetadataDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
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
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Separator,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import {
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldOff,
  Trash2,
} from "lucide-react";
import * as React from "react";
import {
  ALL_PARTICIPANT_SCOPES,
  areDeliveryFiltersEqual,
  buildOutboundSecretPayload,
  extractOutboundEphemeralSecret,
  isSelectedConnectionCurrent,
  parseListConnectionsResponse,
  parseListCredentialsResponse,
  parseListDeliveriesResponse,
  parseListSigningSecretsResponse,
  parseRedriveDeliveriesResponse,
  runGuardedConnectionEffect,
  runRedriveWithLiveFilterReload,
  type DeliveryFilterState,
  type DeliveryStatusFilter,
  type OutboundSecretMode,
  type ParticipantScopeDto,
} from "../lib/connections-model";
import { useCopyOnce } from "./copy-once-dialog";
import { isRecord, readApiError } from "../lib/shared";

interface ConnectionsAdminClientProps {
  readonly workspaceSlug: string;
  readonly initialTab?: "connections" | "deliveries" | "held";
  readonly initialConnections: readonly ConnectionSummaryDto[];
}

function credentialStatusLabel(cred: CredentialSummaryDto): {
  readonly label: string;
  readonly tone: "success" | "warning" | "danger" | "neutral";
} {
  if (cred.revokedAt !== null) {
    return { label: "Revoked", tone: "danger" };
  }
  if (
    cred.expiresAt !== null &&
    new Date(cred.expiresAt).getTime() <= Date.now()
  ) {
    return { label: "Expired", tone: "neutral" };
  }
  if (cred.rotatedAt !== null) {
    return { label: "Rotating", tone: "warning" };
  }
  return { label: "Active", tone: "success" };
}

function canRotateCredential(
  conn: ConnectionSummaryDto,
  cred: CredentialSummaryDto,
): boolean {
  if (conn.status !== "active") return false;
  if (cred.tokenPrefix === "nech_mcp_") return false;
  if (cred.revokedAt !== null || cred.rotatedAt !== null) return false;
  if (
    cred.expiresAt !== null &&
    new Date(cred.expiresAt).getTime() <= Date.now()
  ) {
    return false;
  }
  return true;
}

function signingSecretBadgeTone(
  status: SigningSecretMetadataDto["status"],
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "active":
      return "success";
    case "overlapping":
      return "warning";
    case "revoked":
      return "danger";
    case "expired":
      return "neutral";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

function deliveryBadgeTone(
  status: DeliverySummaryDto["status"],
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "sent":
      return "success";
    case "pending":
    case "leased":
      return "warning";
    case "dead_letter":
      return "danger";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function ConnectionsAdminClient({
  workspaceSlug,
  initialConnections,
  initialTab = "connections",
}: ConnectionsAdminClientProps): React.JSX.Element {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<
    "connections" | "deliveries" | "held"
  >(initialTab);
  const [connections, setConnections] =
    React.useState<readonly ConnectionSummaryDto[]>(initialConnections);
  const [selectedConnectionId, setSelectedConnectionId] = React.useState<
    string | null
  >(initialConnections[0]?.connectionId ?? null);
  const [connectionsError, setConnectionsError] = React.useState<string | null>(
    null,
  );
  const [connectionsNotice, setConnectionsNotice] = React.useState<
    string | null
  >(null);

  const [createDisplayName, setCreateDisplayName] = React.useState("");
  const [createKind, setCreateKind] = React.useState<"agent" | "service">(
    "agent",
  );
  const [createTransport, setCreateTransport] = React.useState<
    "webhook" | "mcp" | "rest" | "a2a"
  >("webhook");
  const [createProvider, setCreateProvider] = React.useState("custom");
  const [createDestinationUrl, setCreateDestinationUrl] = React.useState("");
  const [creatingConnection, setCreatingConnection] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const selectedConnection =
    connections.find((item) => item.connectionId === selectedConnectionId) ??
    null;

  const [editDestinationUrl, setEditDestinationUrl] = React.useState(
    selectedConnection?.destinationUrl ?? "",
  );
  const [updatingDestination, setUpdatingDestination] = React.useState(false);
  const [destinationError, setDestinationError] = React.useState<string | null>(
    null,
  );
  const [revokeConnDialogOpen, setRevokeConnDialogOpen] = React.useState(false);
  const [revokingConn, setRevokingConn] = React.useState(false);

  const [credentials, setCredentials] = React.useState<
    readonly CredentialSummaryDto[]
  >([]);
  const [loadingCredentials, setLoadingCredentials] = React.useState(false);
  const [credentialsError, setCredentialsError] = React.useState<string | null>(
    null,
  );
  const [issueScopes, setIssueScopes] = React.useState<
    readonly ParticipantScopeDto[]
  >(["messages:read", "messages:send"]);
  const [issuingConnectionId, setIssuingConnectionId] = React.useState<
    string | null
  >(null);
  const [busyCredentialId, setBusyCredentialId] = React.useState<string | null>(
    null,
  );

  const [secrets, setSecrets] = React.useState<
    readonly SigningSecretMetadataDto[]
  >([]);
  const [loadingSecrets, setLoadingSecrets] = React.useState(false);
  const [secretsError, setSecretsError] = React.useState<string | null>(null);
  const [outboundSecretMode, setOutboundSecretMode] =
    React.useState<OutboundSecretMode>("generate");
  const [outboundSecretInput, setOutboundSecretInput] = React.useState("");
  const [outboundSecretStatus, setOutboundSecretStatus] = React.useState<
    string | null
  >(null);
  const [inboundSecretInput, setInboundSecretInput] = React.useState("");
  const [submittingSecretTarget, setSubmittingSecretTarget] = React.useState<{
    readonly connectionId: string;
    readonly action: "outbound" | "inbound";
  } | null>(null);
  const [busySecretId, setBusySecretId] = React.useState<string | null>(null);

  const { enqueue: enqueueEphemeralSecretItem, dialog: copyOnceDialog } =
    useCopyOnce();
  const [secretMintPending, setSecretMintPending] = React.useState(false);
  const secretMintPendingRef = React.useRef(false);
  const [deliveryStatusFilter, setDeliveryStatusFilter] =
    React.useState<DeliveryStatusFilter>("dead_letter");
  const [deliveryConnectionFilter, setDeliveryConnectionFilter] =
    React.useState<string>("all");
  const [deliveries, setDeliveries] = React.useState<
    readonly DeliverySummaryDto[]
  >([]);
  const [deliveriesHasMore, setDeliveriesHasMore] = React.useState(false);
  const [nextDeliveryCursor, setNextDeliveryCursor] = React.useState<
    string | null
  >(null);
  const [loadingDeliveries, setLoadingDeliveries] = React.useState(false);
  const [deliveriesError, setDeliveriesError] = React.useState<string | null>(
    null,
  );
  const [redriveSummary, setRedriveSummary] = React.useState<string | null>(
    null,
  );
  const [redrivingKey, setRedrivingKey] = React.useState<string | null>(null);

  const activeTabRef = React.useRef<"connections" | "deliveries">(
    activeTab === "deliveries" ? activeTab : "connections",
  );
  activeTabRef.current = activeTab === "deliveries" ? activeTab : "connections";
  const deliveryFiltersRef = React.useRef<DeliveryFilterState>({
    status: deliveryStatusFilter,
    connectionId: deliveryConnectionFilter,
  });
  deliveryFiltersRef.current = {
    status: deliveryStatusFilter,
    connectionId: deliveryConnectionFilter,
  };
  const selectedConnectionIdRef = React.useRef<string | null>(
    selectedConnectionId,
  );
  selectedConnectionIdRef.current = selectedConnectionId;
  const connectionsListSeqRef = React.useRef(0);
  const connectionsListAbortRef = React.useRef<AbortController | null>(null);
  const detailRequestSeqRef = React.useRef(0);
  const detailAbortRef = React.useRef<AbortController | null>(null);
  const deliveriesRequestSeqRef = React.useRef(0);
  const deliveriesAbortRef = React.useRef<AbortController | null>(null);

  const isSecretMintBusy =
    secretMintPending ||
    issuingConnectionId !== null ||
    busyCredentialId !== null ||
    submittingSecretTarget !== null;

  React.useEffect(() => {
    return () => {
      connectionsListAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      deliveriesAbortRef.current?.abort();
    };
  }, []);

  React.useEffect(() => {
    setEditDestinationUrl(selectedConnection?.destinationUrl ?? "");
    setDestinationError(null);
    setOutboundSecretMode("generate");
    setOutboundSecretInput("");
    setOutboundSecretStatus(null);
  }, [selectedConnection?.connectionId, selectedConnection?.destinationUrl]);

  const encodedSlug = encodeURIComponent(workspaceSlug);

  const refreshConnections = React.useCallback(
    async (preferConnectionId?: string): Promise<void> => {
      connectionsListAbortRef.current?.abort();
      const controller = new AbortController();
      connectionsListAbortRef.current = controller;
      const requestSeq = connectionsListSeqRef.current + 1;
      connectionsListSeqRef.current = requestSeq;

      setConnectionsError(null);
      try {
        const res = await fetch(`/api/workspaces/${encodedSlug}/connections`, {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        const data = await readJsonSafe(res);
        if (
          controller.signal.aborted ||
          requestSeq !== connectionsListSeqRef.current
        ) {
          return;
        }
        if (!res.ok) {
          setConnectionsError(
            readApiError(data, "Unable to refresh workspace connections."),
          );
          return;
        }
        const parsed = parseListConnectionsResponse(data);
        if (parsed !== undefined) {
          setConnections(parsed.connections);
          if (preferConnectionId !== undefined) {
            selectedConnectionIdRef.current = preferConnectionId;
            setSelectedConnectionId(preferConnectionId);
          } else if (
            selectedConnectionIdRef.current === null &&
            parsed.connections[0] !== undefined
          ) {
            selectedConnectionIdRef.current =
              parsed.connections[0].connectionId;
            setSelectedConnectionId(parsed.connections[0].connectionId);
          }
        }
      } catch {
        if (
          controller.signal.aborted ||
          requestSeq !== connectionsListSeqRef.current
        ) {
          return;
        }
        setConnectionsError("Network error while refreshing connections.");
      }
    },
    [encodedSlug],
  );

  const loadSelectedConnectionDetails = React.useCallback(
    async (connectionId: string): Promise<void> => {
      if (
        !isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          connectionId,
        )
      ) {
        return;
      }
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;
      const requestSeq = detailRequestSeqRef.current + 1;
      detailRequestSeqRef.current = requestSeq;

      setLoadingCredentials(true);
      setLoadingSecrets(true);
      setCredentialsError(null);
      setSecretsError(null);
      try {
        const [credRes, secRes] = await Promise.all([
          fetch(
            `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(connectionId)}/credentials`,
            {
              method: "GET",
              cache: "no-store",
              headers: { accept: "application/json" },
              signal: controller.signal,
            },
          ),
          fetch(
            `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(connectionId)}/secrets`,
            {
              method: "GET",
              cache: "no-store",
              headers: { accept: "application/json" },
              signal: controller.signal,
            },
          ),
        ]);
        const [credData, secData] = await Promise.all([
          readJsonSafe(credRes),
          readJsonSafe(secRes),
        ]);
        if (
          controller.signal.aborted ||
          requestSeq !== detailRequestSeqRef.current ||
          !isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            connectionId,
          )
        ) {
          return;
        }
        if (!credRes.ok) {
          setCredentialsError(
            readApiError(credData, "Unable to load connection credentials."),
          );
          setCredentials([]);
        } else {
          const parsed = parseListCredentialsResponse(credData);
          if (parsed !== undefined) {
            setCredentials(parsed.credentials);
          }
        }

        if (!secRes.ok) {
          setSecretsError(
            readApiError(secData, "Unable to load signing secret metadata."),
          );
          setSecrets([]);
        } else {
          const parsed = parseListSigningSecretsResponse(secData);
          if (parsed !== undefined) {
            setSecrets(parsed.secrets);
          }
        }
      } catch {
        if (
          controller.signal.aborted ||
          requestSeq !== detailRequestSeqRef.current ||
          !isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            connectionId,
          )
        ) {
          return;
        }
        setCredentialsError("Network error while loading connection details.");
      } finally {
        if (requestSeq === detailRequestSeqRef.current) {
          setLoadingCredentials(false);
          setLoadingSecrets(false);
        }
      }
    },
    [encodedSlug],
  );

  React.useEffect(() => {
    if (selectedConnectionId === null) {
      detailAbortRef.current?.abort();
      detailRequestSeqRef.current += 1;
      setCredentials([]);
      setSecrets([]);
      return;
    }
    void loadSelectedConnectionDetails(selectedConnectionId);
  }, [selectedConnectionId, loadSelectedConnectionDetails]);

  const loadDeliveriesPage = React.useCallback(
    async (params: {
      readonly status: DeliveryStatusFilter;
      readonly connectionId: string;
      readonly beforeDeliveryId?: string | undefined;
      readonly append: boolean;
    }): Promise<void> => {
      const requestedFilters: DeliveryFilterState = {
        status: params.status,
        connectionId: params.connectionId,
      };
      if (
        !areDeliveryFiltersEqual(deliveryFiltersRef.current, requestedFilters)
      ) {
        return;
      }
      deliveriesAbortRef.current?.abort();
      const controller = new AbortController();
      deliveriesAbortRef.current = controller;
      const requestSeq = deliveriesRequestSeqRef.current + 1;
      deliveriesRequestSeqRef.current = requestSeq;

      setLoadingDeliveries(true);
      setDeliveriesError(null);
      try {
        const url = new URL(
          `/api/workspaces/${encodedSlug}/deliveries`,
          window.location.origin,
        );
        if (params.status !== "all") {
          url.searchParams.set("status", params.status);
        }
        if (params.connectionId !== "all") {
          url.searchParams.set("connectionId", params.connectionId);
        }
        if (params.beforeDeliveryId !== undefined) {
          url.searchParams.set("beforeDeliveryId", params.beforeDeliveryId);
        }
        const res = await fetch(url.toString(), {
          method: "GET",
          cache: "no-store",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        const data = await readJsonSafe(res);
        if (
          controller.signal.aborted ||
          requestSeq !== deliveriesRequestSeqRef.current ||
          !areDeliveryFiltersEqual(deliveryFiltersRef.current, requestedFilters)
        ) {
          return;
        }
        if (!res.ok) {
          setDeliveriesError(
            readApiError(data, "Unable to load outbound deliveries."),
          );
          if (!params.append) {
            setDeliveries([]);
          }
          return;
        }
        const parsed = parseListDeliveriesResponse(data);
        if (parsed !== undefined) {
          setDeliveries((prev) =>
            params.append ? [...prev, ...parsed.items] : parsed.items,
          );
          setDeliveriesHasMore(parsed.hasMore);
          setNextDeliveryCursor(parsed.nextBeforeDeliveryId);
        }
      } catch {
        if (
          controller.signal.aborted ||
          requestSeq !== deliveriesRequestSeqRef.current ||
          !areDeliveryFiltersEqual(deliveryFiltersRef.current, requestedFilters)
        ) {
          return;
        }
        setDeliveriesError("Network error while loading deliveries.");
      } finally {
        if (requestSeq === deliveriesRequestSeqRef.current) {
          setLoadingDeliveries(false);
        }
      }
    },
    [encodedSlug],
  );

  React.useEffect(() => {
    if (activeTab !== "deliveries") return;
    void loadDeliveriesPage({
      status: deliveryStatusFilter,
      connectionId: deliveryConnectionFilter,
      append: false,
    });
  }, [
    activeTab,
    deliveryStatusFilter,
    deliveryConnectionFilter,
    loadDeliveriesPage,
  ]);

  function handleSelectConnection(connectionId: string): void {
    if (connectionId === selectedConnectionIdRef.current) {
      return;
    }
    selectedConnectionIdRef.current = connectionId;
    setRevokeConnDialogOpen(false);
    setInboundSecretInput("");
    setConnectionsNotice(null);
    setDestinationError(null);
    setCredentialsError(null);
    setSecretsError(null);
    setCredentials([]);
    setSecrets([]);
    setSelectedConnectionId(connectionId);
  }

  function handleTabChange(nextTab: string | null): void {
    if (
      nextTab !== "connections" &&
      nextTab !== "deliveries" &&
      nextTab !== "held"
    )
      return;
    router.replace("/w/" + encodedSlug + "/connections?tab=" + nextTab);
    activeTabRef.current = nextTab === "deliveries" ? nextTab : "connections";
    setActiveTab(nextTab);
  }

  function handleStatusFilterChange(next: string): void {
    if (
      next !== "all" &&
      next !== "dead_letter" &&
      next !== "pending" &&
      next !== "leased" &&
      next !== "sent"
    ) {
      return;
    }
    deliveryFiltersRef.current = {
      status: next,
      connectionId: deliveryFiltersRef.current.connectionId,
    };
    setNextDeliveryCursor(null);
    setRedriveSummary(null);
    setDeliveryStatusFilter(next);
  }

  function handleConnectionFilterChange(next: string): void {
    deliveryFiltersRef.current = {
      status: deliveryFiltersRef.current.status,
      connectionId: next,
    };
    setNextDeliveryCursor(null);
    setRedriveSummary(null);
    setDeliveryConnectionFilter(next);
  }

  async function handleCreateConnection(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (creatingConnection) return;
    setCreateError(null);
    setConnectionsNotice(null);

    const trimmedName = createDisplayName.trim();
    if (trimmedName === "") {
      setCreateError("Display name is required.");
      return;
    }

    setCreatingConnection(true);
    try {
      const trimmedDest = createDestinationUrl.trim();
      const res = await fetch(`/api/workspaces/${encodedSlug}/connections`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          displayName: trimmedName,
          participantKind: createKind,
          transport: createTransport,
          provider: createProvider,
          ...(trimmedDest !== "" ? { destinationUrl: trimmedDest } : {}),
        }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok) {
        setCreateError(readApiError(data, "Unable to create connection."));
        return;
      }
      const createdId =
        isRecord(data) && typeof data.connectionId === "string"
          ? data.connectionId
          : undefined;
      setCreateDisplayName("");
      setCreateDestinationUrl("");
      setConnectionsNotice("Connection created.");
      await refreshConnections(createdId);
    } catch {
      setCreateError("Network error while creating connection.");
    } finally {
      setCreatingConnection(false);
    }
  }

  async function handleUpdateDestination(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (selectedConnection === null || updatingDestination) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setDestinationError(null);
    setConnectionsNotice(null);
    setUpdatingDestination(true);
    try {
      const trimmed = editDestinationUrl.trim();
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            destinationUrl: trimmed === "" ? null : trimmed,
          }),
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(data, "Unable to update destination URL.");
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setDestinationError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        refreshList: () => refreshConnections(),
        onCurrentSelected: () => {
          setConnectionsNotice("Destination URL updated.");
        },
        onSwitchedAway: () => {
          setConnectionsNotice(
            `Destination URL updated for ${targetConnectionName}.`,
          );
        },
      });
    } catch {
      const message = "Network error while updating destination URL.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setDestinationError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      setUpdatingDestination(false);
    }
  }

  async function handleRevokeConnection(): Promise<void> {
    if (selectedConnection === null || revokingConn) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setRevokingConn(true);
    setConnectionsError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}`,
        {
          method: "DELETE",
          headers: { accept: "application/json" },
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(data, "Unable to revoke connection.");
        setConnectionsError(
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
            ? message
            : `${targetConnectionName}: ${message}`,
        );
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        refreshList: () => refreshConnections(),
        onCurrentSelected: async () => {
          setRevokeConnDialogOpen(false);
          setConnectionsNotice("Connection revoked.");
          await loadSelectedConnectionDetails(targetConnectionId);
        },
        onSwitchedAway: () => {
          setConnectionsNotice(`Connection ${targetConnectionName} revoked.`);
        },
      });
    } catch {
      const message = "Network error while revoking connection.";
      setConnectionsError(
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
          ? message
          : `${targetConnectionName}: ${message}`,
      );
    } finally {
      setRevokingConn(false);
    }
  }

  async function handleIssueCredential(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (
      selectedConnection === null ||
      issuingConnectionId !== null ||
      secretMintPendingRef.current
    ) {
      return;
    }
    if (issueScopes.length === 0) {
      setCredentialsError("Select at least one scope for the new PAT.");
      return;
    }
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    secretMintPendingRef.current = true;
    setSecretMintPending(true);
    setIssuingConnectionId(targetConnectionId);
    setCredentialsError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}/credentials`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ scopes: issueScopes }),
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(data, "Unable to issue PAT credential.");
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setCredentialsError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        onAlways: () => {
          if (isRecord(data) && typeof data.rawToken === "string") {
            enqueueEphemeralSecretItem({
              title: `Copy your new PAT credential (${targetConnectionName})`,
              description: `This bearer token for ${targetConnectionName} is shown once and is never stored in browser storage.`,
              value: data.rawToken,
              hint:
                typeof data.tokenHint === "string"
                  ? `Token hint: ...${data.tokenHint}`
                  : undefined,
            });
          }
        },
        onCurrentSelected: async () => {
          await loadSelectedConnectionDetails(targetConnectionId);
        },
      });
    } catch {
      const message = "Network error while issuing PAT credential.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setCredentialsError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      secretMintPendingRef.current = false;
      setSecretMintPending(false);
      setIssuingConnectionId(null);
    }
  }

  async function handleRotateCredential(credentialId: string): Promise<void> {
    if (
      selectedConnection === null ||
      busyCredentialId !== null ||
      secretMintPendingRef.current
    ) {
      return;
    }
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    secretMintPendingRef.current = true;
    setSecretMintPending(true);
    setBusyCredentialId(credentialId);
    setCredentialsError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}/credentials/${encodeURIComponent(credentialId)}/rotate`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({}),
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(data, "Unable to rotate credential.");
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setCredentialsError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        onAlways: () => {
          if (isRecord(data) && typeof data.rawToken === "string") {
            enqueueEphemeralSecretItem({
              title: `Copy your rotated PAT credential (${targetConnectionName})`,
              description: `This replacement bearer token for ${targetConnectionName} is shown once while the prior token remains valid during the overlap window.`,
              value: data.rawToken,
              hint:
                typeof data.tokenHint === "string"
                  ? `Token hint: ...${data.tokenHint}`
                  : undefined,
            });
          }
        },
        onCurrentSelected: async () => {
          await loadSelectedConnectionDetails(targetConnectionId);
        },
      });
    } catch {
      const message = "Network error while rotating credential.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setCredentialsError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      secretMintPendingRef.current = false;
      setSecretMintPending(false);
      setBusyCredentialId(null);
    }
  }

  async function handleRevokeCredential(credentialId: string): Promise<void> {
    if (selectedConnection === null || busyCredentialId !== null) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setBusyCredentialId(credentialId);
    setCredentialsError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}/credentials/${encodeURIComponent(credentialId)}/revoke`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({}),
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(data, "Unable to revoke credential.");
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setCredentialsError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        onCurrentSelected: async () => {
          await loadSelectedConnectionDetails(targetConnectionId);
        },
        onSwitchedAway: () => {
          setConnectionsNotice(
            `Credential revoked for ${targetConnectionName}.`,
          );
        },
      });
    } catch {
      const message = "Network error while revoking credential.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setCredentialsError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      setBusyCredentialId(null);
    }
  }

  async function handleSubmitOutboundSecret(
    mode: OutboundSecretMode,
  ): Promise<void> {
    if (
      selectedConnection === null ||
      submittingSecretTarget !== null ||
      secretMintPendingRef.current
    ) {
      return;
    }
    const built = buildOutboundSecretPayload(mode, outboundSecretInput);
    if (!built.ok) {
      setSecretsError(built.error);
      return;
    }
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    secretMintPendingRef.current = true;
    setSecretMintPending(true);
    setSubmittingSecretTarget({
      connectionId: targetConnectionId,
      action: "outbound",
    });
    setSecretsError(null);
    setOutboundSecretStatus(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}/secrets`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(built.body),
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(
          data,
          mode === "import"
            ? "Unable to import outbound signing secret."
            : "Unable to generate outbound signing secret.",
        );
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setSecretsError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      const ephemeral = extractOutboundEphemeralSecret(data);
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        refreshList: () => refreshConnections(),
        onAlways: () => {
          if (ephemeral !== undefined) {
            enqueueEphemeralSecretItem({
              title: `Copy your outbound webhook signing secret (${targetConnectionName})`,
              description: `Store this Standard Webhooks secret for ${targetConnectionName} on your receiver. It is displayed once and never persisted in browser storage.`,
              value: ephemeral,
            });
          }
        },
        onCurrentSelected: async () => {
          if (mode === "import") {
            setOutboundSecretInput("");
            setOutboundSecretStatus("Imported receiver signing secret saved.");
          }
          await loadSelectedConnectionDetails(targetConnectionId);
        },
      });
    } catch {
      const message =
        mode === "import"
          ? "Network error while importing outbound secret."
          : "Network error while generating outbound secret.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setSecretsError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      secretMintPendingRef.current = false;
      setSecretMintPending(false);
      setSubmittingSecretTarget(null);
    }
  }

  async function handleSetInboundSecret(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (selectedConnection === null || submittingSecretTarget !== null) return;
    const trimmed = inboundSecretInput.trim();
    if (trimmed === "") {
      setSecretsError("Paste the provider inbound verification secret.");
      return;
    }
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setSubmittingSecretTarget({
      connectionId: targetConnectionId,
      action: "inbound",
    });
    setSecretsError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}/secrets`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            purpose: "inbound_verify",
            secret: trimmed,
          }),
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(
          data,
          "Unable to save inbound verification secret.",
        );
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setSecretsError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        refreshList: () => refreshConnections(),
        onCurrentSelected: async () => {
          setInboundSecretInput("");
          await loadSelectedConnectionDetails(targetConnectionId);
        },
        onSwitchedAway: () => {
          setConnectionsNotice(
            `Inbound verification secret saved for ${targetConnectionName}.`,
          );
        },
      });
    } catch {
      const message = "Network error while saving inbound secret.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setSecretsError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      setSubmittingSecretTarget(null);
    }
  }

  async function handleRevokeSecret(secretId: string): Promise<void> {
    if (selectedConnection === null || busySecretId !== null) return;
    const targetConnectionId = selectedConnection.connectionId;
    const targetConnectionName = selectedConnection.participantDisplayName;
    setBusySecretId(secretId);
    setSecretsError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(targetConnectionId)}/secrets/${encodeURIComponent(secretId)}/revoke`,
        {
          method: "POST",
          headers: { accept: "application/json" },
        },
      );
      const data = await readJsonSafe(res);
      if (!res.ok) {
        const message = readApiError(data, "Unable to revoke signing secret.");
        if (
          isSelectedConnectionCurrent(
            selectedConnectionIdRef.current,
            targetConnectionId,
          )
        ) {
          setSecretsError(message);
        } else {
          setConnectionsError(`${targetConnectionName}: ${message}`);
        }
        return;
      }
      await runGuardedConnectionEffect({
        targetConnectionId,
        getSelectedConnectionId: () => selectedConnectionIdRef.current,
        refreshList: () => refreshConnections(),
        onCurrentSelected: async () => {
          await loadSelectedConnectionDetails(targetConnectionId);
        },
        onSwitchedAway: () => {
          setConnectionsNotice(
            `Signing secret revoked for ${targetConnectionName}.`,
          );
        },
      });
    } catch {
      const message = "Network error while revoking signing secret.";
      if (
        isSelectedConnectionCurrent(
          selectedConnectionIdRef.current,
          targetConnectionId,
        )
      ) {
        setSecretsError(message);
      } else {
        setConnectionsError(`${targetConnectionName}: ${message}`);
      }
    } finally {
      setBusySecretId(null);
    }
  }

  async function handleRedriveSingle(deliveryId: string): Promise<void> {
    if (redrivingKey !== null) return;
    const startedFilters = deliveryFiltersRef.current;
    setRedrivingKey(deliveryId);
    setDeliveriesError(null);
    setRedriveSummary(null);
    try {
      await runRedriveWithLiveFilterReload({
        executeRedrive: async () => {
          const res = await fetch(
            `/api/workspaces/${encodedSlug}/deliveries/redrive`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                accept: "application/json",
              },
              body: JSON.stringify({ mode: "single", deliveryId }),
            },
          );
          const data = await readJsonSafe(res);
          if (!res.ok) {
            setDeliveriesError(
              readApiError(data, "Unable to redrive delivery."),
            );
            return false;
          }
          const parsed = parseRedriveDeliveriesResponse(data);
          if (
            parsed !== undefined &&
            areDeliveryFiltersEqual(startedFilters, deliveryFiltersRef.current)
          ) {
            setRedriveSummary(
              `Redriven: ${parsed.redriven.length}, skipped inactive: ${parsed.skippedInactive}, more available: ${parsed.hasMore ? "yes" : "no"}.`,
            );
          }
          return true;
        },
        getActiveTab: () => activeTabRef.current,
        getCurrentFilters: () => deliveryFiltersRef.current,
        reloadDeliveries: (currentFilters) =>
          loadDeliveriesPage({
            status: currentFilters.status,
            connectionId: currentFilters.connectionId,
            beforeDeliveryId: undefined,
            append: false,
          }),
      });
    } catch {
      setDeliveriesError("Network error while redriving delivery.");
    } finally {
      setRedrivingKey(null);
    }
  }

  async function handleRedriveBatch(connectionId: string): Promise<void> {
    if (redrivingKey !== null) return;
    const startedFilters = deliveryFiltersRef.current;
    setRedrivingKey(`batch:${connectionId}`);
    setDeliveriesError(null);
    setRedriveSummary(null);
    try {
      await runRedriveWithLiveFilterReload({
        executeRedrive: async () => {
          const res = await fetch(
            `/api/workspaces/${encodedSlug}/deliveries/redrive`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                accept: "application/json",
              },
              body: JSON.stringify({ mode: "batch", connectionId, limit: 50 }),
            },
          );
          const data = await readJsonSafe(res);
          if (!res.ok) {
            setDeliveriesError(
              readApiError(data, "Unable to batch redrive deliveries."),
            );
            return false;
          }
          const parsed = parseRedriveDeliveriesResponse(data);
          if (
            parsed !== undefined &&
            areDeliveryFiltersEqual(startedFilters, deliveryFiltersRef.current)
          ) {
            setRedriveSummary(
              `Batch redrive complete — redriven: ${parsed.redriven.length}, skipped inactive: ${parsed.skippedInactive}, more available: ${parsed.hasMore ? "yes" : "no"}.`,
            );
          }
          return true;
        },
        getActiveTab: () => activeTabRef.current,
        getCurrentFilters: () => deliveryFiltersRef.current,
        reloadDeliveries: (currentFilters) =>
          loadDeliveriesPage({
            status: currentFilters.status,
            connectionId: currentFilters.connectionId,
            beforeDeliveryId: undefined,
            append: false,
          }),
      });
    } catch {
      setDeliveriesError("Network error while batch redriving deliveries.");
    } finally {
      setRedrivingKey(null);
    }
  }

  const connectionById = React.useMemo(() => {
    const map = new Map<string, ConnectionSummaryDto>();
    for (const conn of connections) {
      map.set(conn.connectionId, conn);
    }
    return map;
  }, [connections]);

  const filteredBatchConnection =
    deliveryConnectionFilter !== "all"
      ? (connectionById.get(deliveryConnectionFilter) ?? null)
      : null;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">Connections and Deliveries</h1>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void refreshConnections()}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </div>

        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsList>
            <TabsTab value="connections">
              Connections ({connections.length})
            </TabsTab>
            <TabsTab value="deliveries">Dead-Letter &amp; Deliveries</TabsTab>
            <TabsTab value="held">Held wakes</TabsTab>
          </TabsList>
          <TabsPanel value="held">
            <HeldWakesPanel workspaceSlug={workspaceSlug} />
          </TabsPanel>

          <TabsPanel value="connections" className="mt-6 space-y-6">
            {connectionsError !== null ? (
              <Alert tone="danger">
                <AlertTitle>Connection error</AlertTitle>
                <AlertDescription>{connectionsError}</AlertDescription>
              </Alert>
            ) : null}
            {connectionsNotice !== null ? (
              <Alert tone="success">
                <AlertDescription>{connectionsNotice}</AlertDescription>
              </Alert>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle as="h2">Create connection</CardTitle>
                <CardDescription>
                  Register a new agent or service participant connection for
                  MCP, webhooks, REST, or A2A.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => void handleCreateConnection(e)}
                  className="space-y-4"
                >
                  {createError !== null ? (
                    <Alert tone="danger" data-testid="create-connection-error">
                      <AlertTitle>Could not create connection</AlertTitle>
                      <AlertDescription>{createError}</AlertDescription>
                    </Alert>
                  ) : null}

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Field name="conn-display-name">
                      <FieldLabel htmlFor="conn-display-name">
                        Display name
                      </FieldLabel>
                      <Input
                        id="conn-display-name"
                        value={createDisplayName}
                        maxLength={120}
                        placeholder="Webhook Bot"
                        onChange={(e) => setCreateDisplayName(e.target.value)}
                        disabled={creatingConnection}
                      />
                    </Field>

                    <div>
                      <Select
                        value={createKind}
                        onValueChange={(value) => {
                          if (value === "agent" || value === "service") {
                            setCreateKind(value);
                          }
                        }}
                      >
                        <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                          Participant kind
                        </SelectLabel>
                        <SelectTrigger disabled={creatingConnection}>
                          <SelectValue placeholder="Kind" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectList>
                            <SelectItem value="agent">Agent</SelectItem>
                            <SelectItem value="service">Service</SelectItem>
                          </SelectList>
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <Select
                        value={createTransport}
                        onValueChange={(value) => {
                          if (
                            value === "webhook" ||
                            value === "mcp" ||
                            value === "rest" ||
                            value === "a2a"
                          ) {
                            setCreateTransport(value);
                          }
                        }}
                      >
                        <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                          Transport
                        </SelectLabel>
                        <SelectTrigger disabled={creatingConnection}>
                          <SelectValue placeholder="Transport" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectList>
                            <SelectItem value="webhook">webhook</SelectItem>
                            <SelectItem value="mcp">mcp</SelectItem>
                            <SelectItem value="rest">rest</SelectItem>
                            <SelectItem value="a2a">a2a</SelectItem>
                          </SelectList>
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <Select
                        value={createProvider}
                        onValueChange={(value) => {
                          if (typeof value === "string") {
                            setCreateProvider(value);
                          }
                        }}
                      >
                        <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                          Provider
                        </SelectLabel>
                        <SelectTrigger disabled={creatingConnection}>
                          <SelectValue placeholder="Provider" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectList>
                            <SelectItem value="custom">custom</SelectItem>
                            <SelectItem value="chatgpt">chatgpt</SelectItem>
                            <SelectItem value="grok">grok</SelectItem>
                          </SelectList>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <Field name="conn-destination-url">
                    <FieldLabel htmlFor="conn-destination-url">
                      Outbound destination URL (optional, HTTPS required)
                    </FieldLabel>
                    <Input
                      id="conn-destination-url"
                      value={createDestinationUrl}
                      placeholder="https://hooks.example.com/nech"
                      onChange={(e) => setCreateDestinationUrl(e.target.value)}
                      disabled={creatingConnection}
                    />
                    <FieldDescription>
                      Private, loopback, and metadata addresses are rejected by
                      the egress policy.
                    </FieldDescription>
                  </Field>

                  <Button
                    type="submit"
                    variant="primary"
                    disabled={creatingConnection}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {creatingConnection ? "Creating..." : "Create connection"}
                    </span>
                  </Button>
                </form>
              </CardContent>
            </Card>

            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-4">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-muted">
                  Workspace connections
                </h2>
                {connections.length === 0 ? (
                  <Card>
                    <CardContent className="py-6 text-sm text-ink-muted">
                      No connections yet. Create one above or authorize an MCP
                      OAuth client.
                    </CardContent>
                  </Card>
                ) : (
                  <ul className="space-y-2">
                    {connections.map((conn) => {
                      const isSelected =
                        conn.connectionId === selectedConnectionId;
                      return (
                        <li key={conn.connectionId}>
                          <Button
                            type="button"
                            variant={isSelected ? "primary" : "secondary"}
                            className="h-auto w-full flex-col items-start gap-1 px-3 py-2.5 text-left"
                            onClick={() =>
                              handleSelectConnection(conn.connectionId)
                            }
                          >
                            <span className="flex w-full items-center justify-between gap-2">
                              <span className="truncate font-semibold">
                                {conn.participantDisplayName}
                              </span>
                              <Badge
                                tone={
                                  conn.status === "active"
                                    ? "success"
                                    : "danger"
                                }
                              >
                                {conn.status}
                              </Badge>
                            </span>
                            <span className="flex flex-wrap items-center gap-1.5 text-xs opacity-80">
                              <span>{conn.transport}</span>
                              <span>·</span>
                              <span>{conn.provider}</span>
                              <span>·</span>
                              <span>
                                secrets: {conn.activeInboundSecretCount} in /{" "}
                                {conn.activeOutboundSecretCount} out
                              </span>
                            </span>
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="space-y-6 lg:col-span-8">
                {selectedConnection === null ? (
                  <Card>
                    <CardContent className="py-8 text-center text-sm text-ink-muted">
                      Select a connection to inspect credentials, signing
                      secrets, and destination settings.
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    <Card>
                      <CardHeader>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <CardTitle as="h2">
                              {selectedConnection.participantDisplayName}
                            </CardTitle>
                            <CardDescription>
                              {selectedConnection.participantKind} ·{" "}
                              {selectedConnection.transport} ·{" "}
                              {selectedConnection.provider}
                            </CardDescription>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge
                              tone={
                                selectedConnection.status === "active"
                                  ? "success"
                                  : "danger"
                              }
                            >
                              {selectedConnection.status}
                            </Badge>
                            {selectedConnection.status === "active" ? (
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                onClick={() => setRevokeConnDialogOpen(true)}
                              >
                                <ShieldOff
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                <span>Revoke connection</span>
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <form
                          onSubmit={(e) => void handleUpdateDestination(e)}
                          className="space-y-3"
                        >
                          {destinationError !== null ? (
                            <Alert
                              tone="danger"
                              data-testid="update-destination-error"
                            >
                              <AlertDescription>
                                {destinationError}
                              </AlertDescription>
                            </Alert>
                          ) : null}
                          <Field name="edit-destination-url">
                            <FieldLabel htmlFor="edit-destination-url">
                              Outbound destination URL
                            </FieldLabel>
                            <div className="flex gap-2">
                              <Input
                                id="edit-destination-url"
                                value={editDestinationUrl}
                                onChange={(e) =>
                                  setEditDestinationUrl(e.target.value)
                                }
                                placeholder="https://hooks.example.com/nech"
                                disabled={
                                  selectedConnection.status !== "active" ||
                                  updatingDestination
                                }
                              />
                              <Button
                                type="submit"
                                variant="secondary"
                                disabled={
                                  selectedConnection.status !== "active" ||
                                  updatingDestination
                                }
                              >
                                <Link2 className="h-4 w-4" aria-hidden="true" />
                                <span>
                                  {updatingDestination ? "Saving..." : "Save"}
                                </span>
                              </Button>
                            </div>
                          </Field>
                        </form>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <CardTitle as="h3">Bearer credentials</CardTitle>
                        <CardDescription>
                          PAT credentials support overlap rotation. MCP OAuth
                          credentials rotate only through OAuth refresh tokens
                          and revoke their entire family immediately.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        {credentialsError !== null ? (
                          <Alert tone="danger">
                            <AlertDescription>
                              {credentialsError}
                            </AlertDescription>
                          </Alert>
                        ) : null}

                        {selectedConnection.status === "active" ? (
                          <form
                            onSubmit={(e) => void handleIssueCredential(e)}
                            className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3"
                          >
                            <fieldset className="space-y-2">
                              <legend className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                Issue new PAT scopes
                              </legend>
                              <div className="flex flex-wrap gap-4">
                                {ALL_PARTICIPANT_SCOPES.map((scope) => {
                                  const id = `pat-scope-${scope.replace(":", "-")}`;
                                  return (
                                    <div
                                      key={scope}
                                      className="flex items-center gap-2"
                                    >
                                      <Checkbox
                                        id={id}
                                        checked={issueScopes.includes(scope)}
                                        disabled={isSecretMintBusy}
                                        onCheckedChange={(checked) => {
                                          setIssueScopes((current) =>
                                            checked === true
                                              ? current.includes(scope)
                                                ? current
                                                : [...current, scope]
                                              : current.filter(
                                                  (item) => item !== scope,
                                                ),
                                          );
                                        }}
                                      />
                                      <Label
                                        htmlFor={id}
                                        className="font-mono text-xs cursor-pointer"
                                      >
                                        {scope}
                                      </Label>
                                    </div>
                                  );
                                })}
                              </div>
                            </fieldset>
                            <Button
                              type="submit"
                              variant="primary"
                              size="sm"
                              disabled={isSecretMintBusy}
                            >
                              <KeyRound
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                              <span>
                                {issuingConnectionId ===
                                selectedConnection.connectionId
                                  ? "Issuing..."
                                  : "Issue PAT credential"}
                              </span>
                            </Button>
                          </form>
                        ) : null}

                        {loadingCredentials ? (
                          <p className="text-sm text-ink-muted">
                            Loading credentials...
                          </p>
                        ) : credentials.length === 0 ? (
                          <p className="text-sm text-ink-muted">
                            No bearer credentials recorded for this connection.
                          </p>
                        ) : (
                          <ul className="space-y-2">
                            {credentials.map((cred) => {
                              const isMcp = cred.tokenPrefix === "nech_mcp_";
                              const status = credentialStatusLabel(cred);
                              const rotatable = canRotateCredential(
                                selectedConnection,
                                cred,
                              );
                              return (
                                <li
                                  key={cred.credentialId}
                                  data-testid={`credential-row-${cred.credentialId}`}
                                  data-token-prefix={
                                    cred.tokenPrefix ?? "legacy"
                                  }
                                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3"
                                >
                                  <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Badge
                                        tone={isMcp ? "accent" : "neutral"}
                                      >
                                        {isMcp ? "MCP OAuth" : "PAT"}
                                      </Badge>
                                      <Badge tone={status.tone}>
                                        {status.label}
                                      </Badge>
                                      <span className="font-mono text-xs text-ink-secondary">
                                        {cred.tokenPrefix ?? "nech_"}...
                                        {cred.tokenHint ?? "****"}
                                      </span>
                                    </div>
                                    <p className="font-mono text-xs text-ink-muted">
                                      Scopes: {cred.scopes.join(" ")}
                                    </p>
                                    <p className="text-xs text-ink-muted">
                                      Created{" "}
                                      {formatUtcDateTime(cred.createdAt)} ·
                                      Expires{" "}
                                      {cred.expiresAt === null
                                        ? "Never"
                                        : formatUtcDateTime(cred.expiresAt)}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {rotatable ? (
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        disabled={isSecretMintBusy}
                                        onClick={() =>
                                          void handleRotateCredential(
                                            cred.credentialId,
                                          )
                                        }
                                      >
                                        <RotateCw
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Rotate</span>
                                      </Button>
                                    ) : null}
                                    {cred.revokedAt === null ? (
                                      <Button
                                        type="button"
                                        variant="danger"
                                        size="sm"
                                        disabled={busyCredentialId !== null}
                                        onClick={() =>
                                          void handleRevokeCredential(
                                            cred.credentialId,
                                          )
                                        }
                                      >
                                        <Trash2
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>
                                          {isMcp ? "Revoke family" : "Revoke"}
                                        </span>
                                      </Button>
                                    ) : null}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <CardTitle as="h3">Signing secrets</CardTitle>
                        <CardDescription>
                          Metadata only. Ciphertext and plaintext bytes are
                          never exposed after creation.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        {secretsError !== null ? (
                          <Alert tone="danger">
                            <AlertDescription>{secretsError}</AlertDescription>
                          </Alert>
                        ) : null}

                        {selectedConnection.status === "active" ? (
                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-3 rounded-lg border border-edge bg-surface-subtle p-3">
                              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                                Outbound webhook signing
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  variant={
                                    outboundSecretMode === "generate"
                                      ? "primary"
                                      : "secondary"
                                  }
                                  size="sm"
                                  disabled={isSecretMintBusy}
                                  onClick={() => {
                                    setOutboundSecretMode("generate");
                                    setSecretsError(null);
                                    setOutboundSecretStatus(null);
                                  }}
                                >
                                  <span>Generate secret</span>
                                </Button>
                                <Button
                                  type="button"
                                  variant={
                                    outboundSecretMode === "import"
                                      ? "primary"
                                      : "secondary"
                                  }
                                  size="sm"
                                  disabled={isSecretMintBusy}
                                  onClick={() => {
                                    setOutboundSecretMode("import");
                                    setSecretsError(null);
                                    setOutboundSecretStatus(null);
                                  }}
                                >
                                  <span>Import receiver secret</span>
                                </Button>
                              </div>
                              {outboundSecretStatus !== null ? (
                                <p className="text-xs text-ink-secondary">
                                  {outboundSecretStatus}
                                </p>
                              ) : null}
                              {outboundSecretMode === "generate" ? (
                                <>
                                  <p className="text-xs text-ink-muted">
                                    Generate a server-minted{" "}
                                    <span className="font-mono">whsec_</span>{" "}
                                    key for Standard Webhooks signatures.
                                  </p>
                                  <Button
                                    type="button"
                                    variant="primary"
                                    size="sm"
                                    disabled={isSecretMintBusy}
                                    onClick={() =>
                                      void handleSubmitOutboundSecret(
                                        "generate",
                                      )
                                    }
                                  >
                                    <KeyRound
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {submittingSecretTarget?.connectionId ===
                                        selectedConnection.connectionId &&
                                      submittingSecretTarget.action ===
                                        "outbound"
                                        ? "Generating..."
                                        : "Generate outbound secret"}
                                    </span>
                                  </Button>
                                </>
                              ) : (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    void handleSubmitOutboundSecret("import");
                                  }}
                                  className="space-y-2"
                                >
                                  <Field name="outbound-import-secret">
                                    <FieldLabel htmlFor="outbound-import-secret">
                                      Receiver signing secret
                                    </FieldLabel>
                                    <Input
                                      id="outbound-import-secret"
                                      type="password"
                                      autoComplete="off"
                                      value={outboundSecretInput}
                                      onChange={(e) =>
                                        setOutboundSecretInput(e.target.value)
                                      }
                                      placeholder="whsec_..."
                                      disabled={isSecretMintBusy}
                                    />
                                  </Field>
                                  <Button
                                    type="submit"
                                    variant="primary"
                                    size="sm"
                                    disabled={isSecretMintBusy}
                                  >
                                    <KeyRound
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {submittingSecretTarget?.connectionId ===
                                        selectedConnection.connectionId &&
                                      submittingSecretTarget.action ===
                                        "outbound"
                                        ? "Saving..."
                                        : "Import outbound secret"}
                                    </span>
                                  </Button>
                                </form>
                              )}
                            </div>

                            <form
                              onSubmit={(e) => void handleSetInboundSecret(e)}
                              className="space-y-2 rounded-lg border border-edge bg-surface-subtle p-3"
                            >
                              <Field name="inbound-verify-secret">
                                <FieldLabel htmlFor="inbound-verify-secret">
                                  Inbound verification secret
                                </FieldLabel>
                                <Input
                                  id="inbound-verify-secret"
                                  type="password"
                                  autoComplete="off"
                                  value={inboundSecretInput}
                                  onChange={(e) =>
                                    setInboundSecretInput(e.target.value)
                                  }
                                  placeholder="whsec_..."
                                  disabled={submittingSecretTarget !== null}
                                />
                              </Field>
                              <Button
                                type="submit"
                                variant="secondary"
                                size="sm"
                                disabled={submittingSecretTarget !== null}
                              >
                                <span>Save inbound secret</span>
                              </Button>
                            </form>
                          </div>
                        ) : null}

                        {loadingSecrets ? (
                          <p className="text-sm text-ink-muted">
                            Loading signing secrets...
                          </p>
                        ) : secrets.length === 0 ? (
                          <p className="text-sm text-ink-muted">
                            No signing secrets configured for this connection.
                          </p>
                        ) : (
                          <ul className="space-y-2">
                            {secrets.map((secret) => (
                              <li
                                key={secret.secretId}
                                data-testid={`secret-row-${secret.secretId}`}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3"
                              >
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Badge tone="neutral">
                                      {secret.purpose}
                                    </Badge>
                                    <Badge
                                      tone={signingSecretBadgeTone(
                                        secret.status,
                                      )}
                                    >
                                      {secret.status}
                                    </Badge>
                                    <span className="font-mono text-xs text-ink-secondary">
                                      v{secret.version}
                                    </span>
                                  </div>
                                  <p className="text-xs text-ink-muted">
                                    Created{" "}
                                    {formatUtcDateTime(secret.createdAt)} ·
                                    Expires{" "}
                                    {secret.expiresAt === null
                                      ? "Never"
                                      : formatUtcDateTime(secret.expiresAt)}
                                  </p>
                                </div>
                                {secret.revokedAt === null ? (
                                  <Button
                                    type="button"
                                    variant="danger"
                                    size="sm"
                                    disabled={busySecretId !== null}
                                    onClick={() =>
                                      void handleRevokeSecret(secret.secretId)
                                    }
                                  >
                                    <Trash2
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Revoke secret</span>
                                  </Button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </>
                )}
              </div>
            </div>
          </TabsPanel>

          <TabsPanel value="deliveries" className="mt-6 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle as="h2">Outbound webhook deliveries</CardTitle>
                <CardDescription>
                  Filter delivery attempts by status or connection, inspect
                  dead-letter reasons, and redrive eligible deliveries.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <Select
                      value={deliveryStatusFilter}
                      onValueChange={(value) => {
                        if (typeof value === "string") {
                          handleStatusFilterChange(value);
                        }
                      }}
                    >
                      <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                        Delivery status
                      </SelectLabel>
                      <SelectTrigger>
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectList>
                          <SelectItem value="dead_letter">
                            Dead letter
                          </SelectItem>
                          <SelectItem value="all">All statuses</SelectItem>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="leased">Leased</SelectItem>
                          <SelectItem value="sent">Sent</SelectItem>
                        </SelectList>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Select
                      value={deliveryConnectionFilter}
                      onValueChange={(value) => {
                        if (typeof value === "string") {
                          handleConnectionFilterChange(value);
                        }
                      }}
                    >
                      <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                        Connection filter
                      </SelectLabel>
                      <SelectTrigger>
                        <SelectValue placeholder="All connections" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectList>
                          <SelectItem value="all">All connections</SelectItem>
                          {connections.map((conn) => {
                            const optionLabel = `${conn.participantDisplayName} (${conn.status})`;
                            return (
                              <SelectItem
                                key={conn.connectionId}
                                value={conn.connectionId}
                                label={optionLabel}
                              >
                                {optionLabel}
                              </SelectItem>
                            );
                          })}
                        </SelectList>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-end gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        void loadDeliveriesPage({
                          status: deliveryStatusFilter,
                          connectionId: deliveryConnectionFilter,
                          beforeDeliveryId: undefined,
                          append: false,
                        });
                      }}
                    >
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                      <span>Reload</span>
                    </Button>
                    {filteredBatchConnection !== null ? (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={
                          redrivingKey !== null ||
                          filteredBatchConnection.status !== "active"
                        }
                        onClick={() =>
                          void handleRedriveBatch(
                            filteredBatchConnection.connectionId,
                          )
                        }
                      >
                        <RotateCw className="h-4 w-4" aria-hidden="true" />
                        <span>Batch redrive</span>
                      </Button>
                    ) : null}
                  </div>
                </div>

                {filteredBatchConnection !== null &&
                (filteredBatchConnection.status !== "active" ||
                  filteredBatchConnection.activeOutboundSecretCount === 0) ? (
                  <Alert
                    tone="warning"
                    data-testid="redrive-connection-warning"
                  >
                    <AlertTitle>Connection delivery warning</AlertTitle>
                    <AlertDescription>
                      {filteredBatchConnection.status !== "active"
                        ? "This connection is revoked. Dead-letter deliveries cannot be redriven until an active connection is used."
                        : "This connection has zero active outbound signing secrets. Generate an outbound signing secret before redriving so deliveries do not dead-letter again."}
                    </AlertDescription>
                  </Alert>
                ) : null}

                {deliveriesError !== null ? (
                  <Alert tone="danger">
                    <AlertDescription>{deliveriesError}</AlertDescription>
                  </Alert>
                ) : null}
                {redriveSummary !== null ? (
                  <Alert tone="success" data-testid="redrive-summary">
                    <AlertDescription>{redriveSummary}</AlertDescription>
                  </Alert>
                ) : null}

                <Separator />

                {loadingDeliveries ? (
                  <p className="text-sm text-ink-muted">
                    Loading deliveries...
                  </p>
                ) : deliveries.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No deliveries match the selected filter.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {deliveries.map((delivery) => {
                      const targetConn = connectionById.get(
                        delivery.connectionId,
                      );
                      const warnNoSecret =
                        targetConn !== undefined &&
                        targetConn.activeOutboundSecretCount === 0;
                      const connRevoked =
                        targetConn !== undefined &&
                        targetConn.status !== "active";
                      return (
                        <li
                          key={delivery.id}
                          data-testid={`delivery-row-${delivery.id}`}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={deliveryBadgeTone(delivery.status)}>
                                {delivery.status}
                              </Badge>
                              <span className="text-sm font-medium text-ink">
                                {targetConn?.participantDisplayName ??
                                  delivery.connectionId}
                              </span>
                              <span className="font-mono text-xs text-ink-muted">
                                attempts: {delivery.attempts} · gen:{" "}
                                {delivery.redriveGeneration}
                              </span>
                            </div>
                            <p className="font-mono text-xs text-ink-muted">
                              Reason:{" "}
                              {delivery.deadLetterReason ??
                                delivery.lastFailureCode ??
                                "none"}{" "}
                              · Created {formatUtcDateTime(delivery.createdAt)}
                            </p>
                            {delivery.status === "dead_letter" &&
                            (connRevoked || warnNoSecret) ? (
                              <p className="flex items-center gap-1 text-xs text-warning">
                                <ShieldAlert
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {connRevoked
                                    ? "Connection is revoked."
                                    : "No active outbound signing secret configured."}
                                </span>
                              </p>
                            ) : null}
                          </div>
                          {delivery.status === "dead_letter" ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={redrivingKey !== null || connRevoked}
                              onClick={() =>
                                void handleRedriveSingle(delivery.id)
                              }
                            >
                              <RotateCw
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <span>Redrive</span>
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {deliveriesHasMore && nextDeliveryCursor !== null ? (
                  <div className="flex justify-center pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={loadingDeliveries}
                      onClick={() => {
                        const currentFilters = deliveryFiltersRef.current;
                        void loadDeliveriesPage({
                          status: currentFilters.status,
                          connectionId: currentFilters.connectionId,
                          beforeDeliveryId: nextDeliveryCursor,
                          append: true,
                        });
                      }}
                    >
                      <span>Load older deliveries</span>
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </TabsPanel>
        </Tabs>
      </main>

      {copyOnceDialog}

      <Dialog
        open={revokeConnDialogOpen}
        onOpenChange={(open) => setRevokeConnDialogOpen(open)}
      >
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>Revoke connection?</DialogTitle>
          <DialogDescription>
            Revoking{" "}
            {selectedConnection?.participantDisplayName ?? "this connection"}{" "}
            immediately blocks all bearer tokens, MCP OAuth sessions, SSE
            streams, and webhook deliveries for this connection.
          </DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <DialogClose>Cancel</DialogClose>
            <Button
              type="button"
              variant="danger"
              disabled={revokingConn}
              onClick={() => void handleRevokeConnection()}
            >
              <span>{revokingConn ? "Revoking..." : "Confirm revoke"}</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
