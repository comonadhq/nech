import type {
  DecidePendingAnswerInputDto,
  DecidePendingAnswerResponseDto,
  EndAnswerPermissionResponseDto,
  ListAnswerPermissionsResponseDto,
  ListHeldFilesResponseDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { parseListHeldFilesResponse } from "../../lib/held-files";
import { HELD_TEXT_QUERY_NAME } from "../../lib/held-text-query";
import {
  parseDecidePendingAnswerResponse,
  parseEndAnswerPermissionResponse,
  parseListAnswerPermissionsResponse,
  parseListPendingAnswersResponse,
} from "../../lib/m5-client-model";
import { readApiError, readApiErrorDto, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export type AnswerWriteOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly code: string | null;
      readonly message: string;
    };

const pathOf = (workspaceSlug: string, name: string) =>
  `/api/workspaces/${encodeURIComponent(workspaceSlug)}/knowledge/${name}`;

async function read<T>(
  path: string,
  parse: (raw: unknown) => T | undefined,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetchWorkspaceApi(path, {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal,
  });
  const raw = await readJsonSafe(response);
  if (!response.ok)
    throw new Error(readApiError(raw, "Unable to load this view."));
  const data = parse(raw);
  if (data === undefined) throw new Error("Invalid workspace response.");
  return data;
}

async function write<T>(
  path: string,
  body: object,
  parse: (raw: unknown) => T | undefined,
): Promise<AnswerWriteOutcome<T>> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return {
      ok: false,
      status: null,
      code: null,
      message:
        "No answer from Nech. Check your connection and press again. One press counts only one time.",
    };
  }
  const raw = await readJsonSafe(response);
  const data = response.ok ? parse(raw) : undefined;
  return data === undefined
    ? {
        ok: false,
        status: response.ok ? null : response.status,
        code: readApiErrorDto(raw)?.code ?? null,
        message: readApiError(raw, "Nech could not save this. Try again."),
      }
    : { ok: true, data };
}

export const fetchPendingAnswers = (
  workspaceSlug: string,
  signal: AbortSignal,
): Promise<ListPendingAnswersResponseDto> =>
  read(
    `${pathOf(workspaceSlug, "pending-answers")}?includeMessages=true&includeWhatGoesOut=true&includeAlsoWrote=true`,
    parseListPendingAnswersResponse,
    signal,
  );

export const fetchHeldFiles = (
  workspaceSlug: string,
  heldTextId: string,
  signal: AbortSignal,
): Promise<ListHeldFilesResponseDto> =>
  read(
    `${pathOf(workspaceSlug, "pending-answers/files")}?${HELD_TEXT_QUERY_NAME}=${encodeURIComponent(heldTextId)}`,
    parseListHeldFilesResponse,
    signal,
  );

export const submitAnswerDecision = (
  workspaceSlug: string,
  input: DecidePendingAnswerInputDto,
): Promise<AnswerWriteOutcome<DecidePendingAnswerResponseDto>> =>
  write(
    pathOf(workspaceSlug, "pending-answers"),
    input,
    parseDecidePendingAnswerResponse,
  );

export const fetchAnswerPermissions = (
  workspaceSlug: string,
  agentParticipantId: string,
  signal: AbortSignal,
): Promise<ListAnswerPermissionsResponseDto> =>
  read(
    `${pathOf(workspaceSlug, "answer-permissions")}?agentParticipantId=${agentParticipantId}`,
    parseListAnswerPermissionsResponse,
    signal,
  );

export const submitPermissionEnd = (
  workspaceSlug: string,
  permissionId: string,
): Promise<AnswerWriteOutcome<EndAnswerPermissionResponseDto>> =>
  write(
    pathOf(workspaceSlug, "answer-permissions"),
    { permissionId },
    parseEndAnswerPermissionResponse,
  );
