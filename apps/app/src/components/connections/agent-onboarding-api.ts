"use client";

import type {
  AgentPresetTransport,
  CreateConnectionResponseDto,
  ParticipantScopeDto,
} from "@nech/contracts";
import { parseCreateConnectionClientResponse } from "../../lib/connections-model";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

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
  input:
    | GuidedCreateConnectionInput
    | {
        readonly participantId: string;
        readonly transport: AgentPresetTransport;
        readonly provider: string;
        readonly destinationUrl?: string;
      },
): Promise<GuidedApiResult<CreateConnectionResponseDto>> {
  const encodedSlug = encodeURIComponent(workspaceSlug);
  let response: Response;
  try {
    response = await fetchWorkspaceApi(
      `/api/workspaces/${encodedSlug}/connections`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(input),
      },
    );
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
    response = await fetchWorkspaceApi(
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

export interface MutableBooleanRef {
  current: boolean;
}

export async function runGuidedPatMintWithLock(params: {
  readonly localLockRef: MutableBooleanRef;
  readonly sharedLockRef?: MutableBooleanRef | undefined;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onSharedPendingChange?: ((pending: boolean) => void) | undefined;
  readonly execute: () => Promise<GuidedApiResult<IssuedGuidedPat>>;
  readonly onSuccess: (data: IssuedGuidedPat) => Promise<void> | void;
  readonly onError: (error: string) => void;
}): Promise<boolean> {
  if (params.localLockRef.current || params.sharedLockRef?.current === true) {
    return false;
  }
  params.localLockRef.current = true;
  if (params.sharedLockRef !== undefined) {
    params.sharedLockRef.current = true;
  }
  params.onPendingChange(true);
  params.onSharedPendingChange?.(true);
  try {
    const outcome = await params.execute();
    if (!outcome.ok) {
      params.onError(outcome.error);
      return false;
    }
    await params.onSuccess(outcome.data);
    return true;
  } finally {
    params.localLockRef.current = false;
    if (params.sharedLockRef !== undefined) {
      params.sharedLockRef.current = false;
    }
    params.onPendingChange(false);
    params.onSharedPendingChange?.(false);
  }
}
