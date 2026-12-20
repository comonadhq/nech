"use client";

import type {
  AgentPresetTransport,
  CreateConnectionResponseDto,
  ParticipantScopeDto,
} from "@nech/contracts";
import { parseCreateConnectionClientResponse } from "../../lib/connections-model";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";

export interface GuidedCreateConnectionInput {
  readonly displayName: string;
  readonly participantKind: "agent" | "service";
  readonly transport: AgentPresetTransport;
  readonly provider: string;
  readonly destinationUrl?: string | undefined;
  readonly joinGeneral?: boolean | undefined;
  readonly channelIds?: readonly string[] | undefined;
}

export type GuidedApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string };

export async function createGuidedAgentConnection(
  workspaceSlug: string,
  input: GuidedCreateConnectionInput,
): Promise<GuidedApiResult<CreateConnectionResponseDto>> {
  const encodedSlug = encodeURIComponent(workspaceSlug);
  let response: Response;
  try {
    response = await fetch(`/api/workspaces/${encodedSlug}/connections`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(input),
    });
  } catch {
    return {
      ok: false,
      error: "Network error while creating agent connection.",
    };
  }
  if (response.status === 401) {
    window.location.assign("/login");
    return { ok: false, error: "Session expired." };
  }
  const payload = await readJsonSafe(response);
  if (!response.ok) {
    return {
      ok: false,
      error: readApiError(payload, "Unable to create connection."),
    };
  }
  const parsed = parseCreateConnectionClientResponse(payload);
  if (parsed === undefined) {
    return { ok: false, error: "Invalid create connection response." };
  }
  return { ok: true, data: parsed };
}

export interface IssuedGuidedPat {
  readonly credentialId: string;
  readonly rawToken: string;
  readonly tokenHint: string;
}

export async function issueGuidedAgentPat(
  workspaceSlug: string,
  connectionId: string,
  scopes: readonly ParticipantScopeDto[],
): Promise<GuidedApiResult<IssuedGuidedPat>> {
  const encodedSlug = encodeURIComponent(workspaceSlug);
  let response: Response;
  try {
    response = await fetch(
      `/api/workspaces/${encodedSlug}/connections/${encodeURIComponent(connectionId)}/credentials`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ scopes }),
      },
    );
  } catch {
    return { ok: false, error: "Network error while issuing PAT credential." };
  }
  if (response.status === 401) {
    window.location.assign("/login");
    return { ok: false, error: "Session expired." };
  }
  const payload = await readJsonSafe(response);
  if (!response.ok) {
    return {
      ok: false,
      error: readApiError(payload, "Unable to issue PAT credential."),
    };
  }
  if (
    !isRecord(payload) ||
    typeof payload.credentialId !== "string" ||
    typeof payload.rawToken !== "string" ||
    typeof payload.tokenHint !== "string"
  ) {
    return { ok: false, error: "Invalid PAT credential response." };
  }
  return {
    ok: true,
    data: {
      credentialId: payload.credentialId,
      rawToken: payload.rawToken,
      tokenHint: payload.tokenHint,
    },
  };
}
