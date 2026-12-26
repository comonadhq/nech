"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { parseListArtefactsResponse } from "../../lib/m4-client-model";
import {
  parseGetMemoryResponse,
  parseListMemoriesResponse,
} from "../../lib/m5-client-model";
import type {
  FactCheck,
  NewHandoffDraft,
  PickedFact,
  PickedFile,
} from "../../lib/new-handoff";
import { readApiErrorDto } from "../../lib/shared";
import { AccessLostError, readWorkspace } from "../list-page/read-workspace";
import { useOptionalWorkspaceId } from "../providers";

const FAILURE = "Unable to read the facts and files.";

function useFacts(workspaceSlug: string, query: string | null) {
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  return useInfiniteQuery({
    queryKey: ["facts-to-add", scope, query],
    enabled: query !== null,
    retry: false,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `memories?statuses=active&${query}${pageParam === "" ? "" : `&cursor=${encodeURIComponent(pageParam)}`}`,
        parse: parseListMemoriesResponse,
        failure: FAILURE,
        signal,
      }),
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
  });
}

export function useThingsToAdd(workspaceSlug: string, chatId: string | null) {
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const everywhere = useFacts(workspaceSlug, "scope=workspace");
  const inChat = useFacts(
    workspaceSlug,
    chatId === null ? null : `scope=conversation&conversationId=${chatId}`,
  );
  const artefacts = useQuery({
    queryKey: ["files-to-add", scope],
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: "artefacts?limit=100",
        parse: parseListArtefactsResponse,
        failure: FAILURE,
        signal,
      }),
  });
  const facts = React.useMemo(
    () =>
      [...(inChat.data?.pages ?? []), ...(everywhere.data?.pages ?? [])]
        .flatMap(({ records }) => records)
        .map(({ id, title, currentVersion, conversationId }): PickedFact => ({
          id,
          title,
          version: currentVersion,
          chatId: conversationId,
          check: null,
        })),
    [inChat.data, everywhere.data],
  );
  const files = React.useMemo(
    () =>
      (artefacts.data?.artefacts ?? []).flatMap(
        ({
          id,
          conversationId,
          isRestricted,
          revokedAt,
          latestVersion,
        }): readonly PickedFile[] =>
          isRestricted ||
          revokedAt !== null ||
          latestVersion === null ||
          latestVersion.revokedAt !== null ||
          latestVersion.scanStatus !== "clean"
            ? []
            : [
                {
                  id,
                  name: latestVersion.filename,
                  versionId: latestVersion.id,
                  conversationId,
                },
              ],
      ),
    [artefacts.data],
  );
  const reads = [everywhere, inChat, artefacts];
  const older = [inChat, everywhere].find(({ hasNextPage }) => hasNextPage);
  return {
    facts,
    files,
    hasFailed: reads.some(({ isError }) => isError),
    refresh: () => {
      for (const { isError, refetch } of reads) if (isError) void refetch();
    },
    readMore: older === undefined ? null : () => void older.fetchNextPage(),
  };
}

async function checkFact(
  workspaceSlug: string,
  fact: PickedFact,
): Promise<PickedFact> {
  const answer = (check: FactCheck | null) => ({ ...fact, check });
  try {
    const { record } = await readWorkspace({
      workspaceSlug,
      path: `memories/${fact.id}`,
      parse: parseGetMemoryResponse,
      failure: FAILURE,
      signal: new AbortController().signal,
    });
    if (record.status !== "active") return answer({ kind: "gone" });
    return answer(
      record.currentVersion === fact.version
        ? null
        : {
            kind: "changed",
            title: record.title,
            version: record.currentVersion,
          },
    );
  } catch (error) {
    return answer({
      kind: error instanceof AccessLostError ? "gone" : "unread",
    });
  }
}

export const checkFacts = (
  workspaceSlug: string,
  facts: readonly PickedFact[],
): Promise<readonly PickedFact[]> =>
  Promise.all(facts.map((fact) => checkFact(workspaceSlug, fact)));

export async function repairFacts(
  workspaceSlug: string,
  raw: unknown,
  draft: NewHandoffDraft,
): Promise<NewHandoffDraft | null> {
  const code = readApiErrorDto(raw)?.code;
  if (code !== "MEMORY_VERSION_CONFLICT" && code !== "MEMORY_UNAVAILABLE")
    return null;
  const facts = await checkFacts(workspaceSlug, draft.facts);
  return facts.some(({ check }) => check !== null) ? { ...draft, facts } : null;
}
