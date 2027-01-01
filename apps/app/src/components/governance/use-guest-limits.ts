"use client";

import type { GetConnectLimitsResponseDto } from "@nech/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";
import {
  fetchConnectLimits,
  updateConnectLimits,
} from "../contacts/contacts-api";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";

const REFRESH_INTERVAL_MS = 60_000;

export type GuestLimitName = "maxContacts" | "maxPendingInvitations";
export type GuestLimits = Readonly<Record<GuestLimitName, number>>;
export type GuestLimitsDraft = Readonly<
  Partial<Record<GuestLimitName, string>>
>;

export interface GuestLimitsNews {
  readonly isSaved: boolean;
  readonly text: string;
}

export const showLimits = (
  { maxContacts, maxPendingInvitations }: GuestLimits,
  draft: GuestLimitsDraft | null,
): Readonly<Record<GuestLimitName, string>> => ({
  maxContacts: String(maxContacts),
  maxPendingInvitations: String(maxPendingInvitations),
  ...draft,
});

export const readChangedLimits = ({
  maxContacts,
  maxPendingInvitations,
}: GuestLimitsDraft): Partial<GuestLimits> => ({
  ...(maxContacts === undefined ? {} : { maxContacts: Number(maxContacts) }),
  ...(maxPendingInvitations === undefined
    ? {}
    : { maxPendingInvitations: Number(maxPendingInvitations) }),
});

export function describeLimitsSave({
  isConfirmed,
  wanted,
  recorded,
}: {
  readonly isConfirmed: boolean;
  readonly wanted: Partial<GuestLimits>;
  readonly recorded: GuestLimits | null;
}): GuestLimitsNews {
  const hasNumber = (name: GuestLimitName) =>
    wanted[name] === undefined || wanted[name] === recorded?.[name];
  if (
    isConfirmed ||
    (recorded !== null &&
      hasNumber("maxContacts") &&
      hasNumber("maxPendingInvitations"))
  )
    return { isSaved: true, text: "The limits are saved." };
  return {
    isSaved: false,
    text:
      recorded === null
        ? "Nech does not know if the limits are saved. Check your connection, then save them again."
        : "Nech did not save the limits. Your numbers are still here. Try again.",
  };
}

export function useGuestLimits(
  workspaceSlug: string,
  initialLimits: GetConnectLimitsResponseDto | null,
) {
  const queryClient = useOptionalQueryClient();
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const queryKey = ["guest-limits", scope] as const;
  const limits = useQuery(
    {
      queryKey,
      retry: false,
      refetchInterval: REFRESH_INTERVAL_MS,
      ...(initialLimits === null ? {} : { initialData: initialLimits }),
      queryFn: ({ signal }) => fetchConnectLimits(workspaceSlug, signal),
    },
    queryClient,
  );
  useWorkspaceEvent(["contacts", "invitations"], () => void limits.refetch());
  const saving = useMutation(
    {
      mutationFn: async (wanted: Partial<GuestLimits>) => {
        const outcome = await updateConnectLimits(workspaceSlug, wanted);
        return {
          outcome,
          recorded: outcome.ok ? null : await limits.refetch(),
        };
      },
    },
    queryClient,
  );
  const [draft, setDraft] = React.useState<GuestLimitsDraft | null>(null);
  const [news, setNews] = React.useState<GuestLimitsNews | null>(null);

  async function save() {
    if (draft === null || saving.isPending) return;
    setNews(null);
    const wanted = readChangedLimits(draft);
    const { outcome, recorded } = await saving.mutateAsync(wanted);
    if (outcome.ok) {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, outcome.data);
    }
    const result = describeLimitsSave({
      isConfirmed: outcome.ok,
      wanted,
      recorded: recorded?.isSuccess === true ? recorded.data : null,
    });
    if (result.isSaved) setDraft(null);
    setNews(result);
  }

  return {
    limits: limits.data,
    hasReadFailed: limits.isError,
    readAgain: () => void limits.refetch(),
    draft,
    news,
    isSaving: saving.isPending,
    change: (name: GuestLimitName, value: string) => {
      setNews(null);
      setDraft((before) => ({ ...before, [name]: value }));
    },
    discard: () => {
      setNews(null);
      setDraft(null);
    },
    save,
  };
}
