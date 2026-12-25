import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
  SigningSecretMetadataDto,
} from "@nech/contracts";
import {
  extractOutboundEphemeralSecret,
  parseListConnectionsResponse,
  parseListCredentialsResponse,
  parseListSigningSecretsResponse,
} from "../../lib/connections-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { connectionsBase, type ApiOutcome } from "./connections-api";

export async function fetchConnectionSecrets(
  workspaceSlug: string,
  connectionId: string,
  signal?: AbortSignal,
): Promise<readonly SigningSecretMetadataDto[]> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/secrets`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: signal ?? null,
      },
    );
  } catch {
    throw new Error("Network error while loading signing secret metadata.");
  }
  const data = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(
      readApiError(data, "Unable to load signing secret metadata."),
    );
  }
  const parsed = parseListSigningSecretsResponse(data);
  if (parsed === undefined) {
    throw new Error("Unable to load signing secret metadata.");
  }
  return parsed.secrets;
}

export async function submitOutboundSigningSecret(
  workspaceSlug: string,
  connectionId: string,
  mode: "generate" | "import",
  body:
    | { readonly purpose: "outbound_sign" }
    | { readonly purpose: "outbound_sign"; readonly secret: string },
): Promise<ApiOutcome<{ readonly ephemeralSecret: string | undefined }>> {
  try {
    const res = await fetchWorkspaceApi(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/secrets`,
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
      return {
        ok: false,
        error: readApiError(
          data,
          mode === "import"
            ? "Unable to import outbound signing secret."
            : "Unable to generate outbound signing secret.",
        ),
      };
    }
    return {
      ok: true,
      data: { ephemeralSecret: extractOutboundEphemeralSecret(data) },
    };
  } catch {
    return {
      ok: false,
      error:
        mode === "import"
          ? "Network error while importing outbound secret."
          : "Network error while generating outbound secret.",
    };
  }
}

export async function setInboundSigningSecret(
  workspaceSlug: string,
  connectionId: string,
  secret: string,
): Promise<ApiOutcome<void>> {
  try {
    const res = await fetchWorkspaceApi(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/secrets`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ purpose: "inbound_verify", secret }),
      },
    );
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: readApiError(
          data,
          "Unable to save inbound verification secret.",
        ),
      };
    }
    return { ok: true, data: undefined };
  } catch {
    return { ok: false, error: "Network error while saving inbound secret." };
  }
}

export async function revokeConnectionSigningSecret(
  workspaceSlug: string,
  connectionId: string,
  secretId: string,
): Promise<ApiOutcome<void>> {
  try {
    const res = await fetchWorkspaceApi(
      `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/secrets/${encodeURIComponent(secretId)}/revoke`,
      { method: "POST", headers: { accept: "application/json" } },
    );
    const data = await readJsonSafe(res);
    if (!res.ok) {
      return {
        ok: false,
        error: readApiError(data, "Unable to revoke signing secret."),
      };
    }
    return { ok: true, data: undefined };
  } catch {
    return {
      ok: false,
      error: "Network error while revoking signing secret.",
    };
  }
}

export async function fetchMemberConnections(
  workspaceSlug: string,
  signal?: AbortSignal,
): Promise<readonly ConnectionSummaryDto[]> {
  const res = await fetchWorkspaceApi(connectionsBase(workspaceSlug), {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal: signal ?? null,
  });
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load agent connections."));
  }
  const parsed = parseListConnectionsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid connections response.");
  }
  return parsed.connections;
}

export async function fetchMemberCredentials(
  workspaceSlug: string,
  connectionId: string,
  signal?: AbortSignal,
): Promise<readonly CredentialSummaryDto[]> {
  const res = await fetchWorkspaceApi(
    `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}/credentials`,
    {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: signal ?? null,
    },
  );
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load OAuth credentials."));
  }
  const parsed = parseListCredentialsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid credentials response.");
  }
  return parsed.credentials;
}

export async function createMemberConnection(
  workspaceSlug: string,
  input: { readonly displayName: string; readonly provider: string },
): Promise<unknown> {
  const res = await fetchWorkspaceApi(connectionsBase(workspaceSlug), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      transport: "mcp",
      participantKind: "agent",
      displayName: input.displayName,
      provider: input.provider,
    }),
  });
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to create agent connection."));
  }
  return raw;
}

export async function revokeMemberConnection(
  workspaceSlug: string,
  connectionId: string,
): Promise<void> {
  const res = await fetchWorkspaceApi(
    `${connectionsBase(workspaceSlug)}/${encodeURIComponent(connectionId)}`,
    { method: "DELETE", headers: { accept: "application/json" } },
  );
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to revoke agent connection."));
  }
}

export async function revokeMemberCredential(
  workspaceSlug: string,
  connectionId: string,
  credentialId: string,
): Promise<void> {
  const res = await fetchWorkspaceApi(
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
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to revoke OAuth token."));
  }
}
