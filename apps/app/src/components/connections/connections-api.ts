import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
  ListDeliveriesResponseDto,
  RedriveDeliveriesResponseDto,
} from "@nech/contracts";
import {
  parseListConnectionsResponse,
  parseListCredentialsResponse,
  parseListDeliveriesResponse,
  parseRedriveDeliveriesResponse,
  type DeliveryStatusFilter,
  type ParticipantScopeDto,
} from "../../lib/connections-model";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";

export type ApiOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string };

export function connectionsBase(workspaceSlug: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceSlug)}/connections`;
}

export async function fetchAdminConnections(
  workspaceSlug: string,
  signal?: AbortSignal,
): Promise<readonly ConnectionSummaryDto[]> {
  let res: Response;
  try {
    res = await fetch(connectionsBase(workspaceSlug), {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: signal ?? null,
    });
  } catch {
    throw new Error("Network error while refreshing connections.");
  }
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(
      readApiError(data, "Unable to refresh workspace connections."),
    );
  }
  const parsed = parseListConnectionsResponse(data);
  if (parsed === undefined) {
    throw new Error("Unable to refresh workspace connections.");
  }
  return parsed.connections;
}

export async function fetchConnectionCredentials(
  workspaceSlug: string,
  connectionId: string,
  signal?: AbortSignal,
): Promise<readonly CredentialSummaryDto[]> {
  let res: Response;
  try {
    res = await fetch(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/credentials`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: signal ?? null,
      },
    );
  } catch {
    throw new Error("Network error while loading connection details.");
  }
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(
      readApiError(data, "Unable to load connection credentials."),
    );
  }
  const parsed = parseListCredentialsResponse(data);
  if (parsed === undefined) {
    throw new Error("Unable to load connection credentials.");
  }
  return parsed.credentials;
}

export async function createAdminConnection(
  workspaceSlug: string,
  body: {
    readonly displayName: string;
    readonly participantKind: "agent" | "service";
    readonly transport: "webhook" | "mcp" | "rest" | "a2a";
    readonly provider: string;
    readonly destinationUrl?: string;
  },
): Promise<ApiOutcome<{ readonly connectionId: string | undefined }>> {
  try {
    const res = await fetch(connectionsBase(workspaceSlug), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: readApiError(data, "Unable to create connection."),
      };
    }
    const connectionId =
      isRecord(data) && typeof data.connectionId === "string"
        ? data.connectionId
        : undefined;
    return { ok: true, data: { connectionId } };
  } catch {
    return { ok: false, error: "Network error while creating connection." };
  }
}

export async function updateConnectionDestination(
  workspaceSlug: string,
  connectionId: string,
  destinationUrl: string | null,
): Promise<ApiOutcome<void>> {
  try {
    const res = await fetch(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}`,
      {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ destinationUrl }),
      },
    );
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: readApiError(data, "Unable to update destination URL."),
      };
    }
    return { ok: true, data: undefined };
  } catch {
    return {
      ok: false,
      error: "Network error while updating destination URL.",
    };
  }
}

export async function revokeAdminConnection(
  workspaceSlug: string,
  connectionId: string,
): Promise<ApiOutcome<void>> {
  try {
    const res = await fetch(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}`,
      { method: "DELETE", headers: { accept: "application/json" } },
    );
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: readApiError(data, "Unable to revoke connection."),
      };
    }
    return { ok: true, data: undefined };
  } catch {
    return { ok: false, error: "Network error while revoking connection." };
  }
}

export async function issueConnectionCredential(
  workspaceSlug: string,
  connectionId: string,
  scopes: readonly ParticipantScopeDto[],
): Promise<
  ApiOutcome<{
    readonly rawToken: string | undefined;
    readonly tokenHint: string | undefined;
  }>
> {
  try {
    const res = await fetch(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/credentials`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ scopes }),
      },
    );
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: readApiError(data, "Unable to issue PAT credential."),
      };
    }
    return {
      ok: true,
      data: {
        rawToken:
          isRecord(data) && typeof data.rawToken === "string"
            ? data.rawToken
            : undefined,
        tokenHint:
          isRecord(data) && typeof data.tokenHint === "string"
            ? data.tokenHint
            : undefined,
      },
    };
  } catch {
    return {
      ok: false,
      error: "Network error while issuing PAT credential.",
    };
  }
}

export async function rotateConnectionCredential(
  workspaceSlug: string,
  connectionId: string,
  credentialId: string,
): Promise<
  ApiOutcome<{
    readonly rawToken: string | undefined;
    readonly tokenHint: string | undefined;
  }>
> {
  try {
    const res = await fetch(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/credentials/${encodeURIComponent(credentialId)}/rotate`,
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
      return {
        ok: false,
        error: readApiError(data, "Unable to rotate credential."),
      };
    }
    return {
      ok: true,
      data: {
        rawToken:
          isRecord(data) && typeof data.rawToken === "string"
            ? data.rawToken
            : undefined,
        tokenHint:
          isRecord(data) && typeof data.tokenHint === "string"
            ? data.tokenHint
            : undefined,
      },
    };
  } catch {
    return { ok: false, error: "Network error while rotating credential." };
  }
}

export async function revokeConnectionCredential(
  workspaceSlug: string,
  connectionId: string,
  credentialId: string,
): Promise<ApiOutcome<void>> {
  try {
    const res = await fetch(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/credentials/${encodeURIComponent(credentialId)}/revoke`,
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
      return {
        ok: false,
        error: readApiError(data, "Unable to revoke credential."),
      };
    }
    return { ok: true, data: undefined };
  } catch {
    return { ok: false, error: "Network error while revoking credential." };
  }
}

export async function fetchDeliveriesPage(
  workspaceSlug: string,
  params: {
    readonly status: DeliveryStatusFilter;
    readonly connectionId: string;
    readonly beforeDeliveryId?: string;
  },
  signal?: AbortSignal,
): Promise<ListDeliveriesResponseDto> {
  const query = new URLSearchParams();
  if (params.status !== "all") query.set("status", params.status);
  if (params.connectionId !== "all")
    query.set("connectionId", params.connectionId);
  if (params.beforeDeliveryId !== undefined)
    query.set("beforeDeliveryId", params.beforeDeliveryId);
  const suffix = query.toString();
  const path = `/api/workspaces/${encodeURIComponent(workspaceSlug)}/deliveries${suffix === "" ? "" : `?${suffix}`}`;
  let res: Response;
  try {
    res = await fetch(path, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: signal ?? null,
    });
  } catch {
    throw new Error("Network error while loading deliveries.");
  }
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(data, "Unable to load outbound deliveries."));
  }
  const parsed = parseListDeliveriesResponse(data);
  if (parsed === undefined) {
    throw new Error("Unable to load outbound deliveries.");
  }
  return parsed;
}

export async function redriveDeliveries(
  workspaceSlug: string,
  body:
    | { readonly mode: "single"; readonly deliveryId: string }
    | {
        readonly mode: "batch";
        readonly connectionId: string;
        readonly limit: number;
      },
): Promise<ApiOutcome<RedriveDeliveriesResponseDto | undefined>> {
  const fallback =
    body.mode === "single"
      ? "Unable to redrive delivery."
      : "Unable to batch redrive deliveries.";
  try {
    const res = await fetch(
      `/api/workspaces/${encodeURIComponent(workspaceSlug)}/deliveries/redrive`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return { ok: false, error: readApiError(data, fallback) };
    }
    return { ok: true, data: parseRedriveDeliveriesResponse(data) };
  } catch {
    return {
      ok: false,
      error:
        body.mode === "single"
          ? "Network error while redriving delivery."
          : "Network error while batch redriving deliveries.",
    };
  }
}
