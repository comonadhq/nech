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

export type GuestLimitName = "maxContacts" | "maxPendingInvitations";
export type GuestLimits = Readonly<Record<GuestLimitName, number>>;
export type GuestLimitsDraft = Readonly<Record<GuestLimitName, string>>;

export interface GuestLimitsNews {
  readonly isSaved: boolean;
  readonly text: string;
}

export const startGuestLimitsDraft = ({
  maxContacts,
  maxPendingInvitations,
}: GuestLimits): GuestLimitsDraft => ({
  maxContacts: String(maxContacts),
  maxPendingInvitations: String(maxPendingInvitations),
});

export function describeLimitsSave({
  isConfirmed,
  wanted,
  recorded,
}: {
  readonly isConfirmed: boolean;
  readonly wanted: GuestLimits;
  readonly recorded: GuestLimits | null;
}): GuestLimitsNews {
  if (
    isConfirmed ||
    (recorded?.maxContacts === wanted.maxContacts &&
      recorded.maxPendingInvitations === wanted.maxPendingInvitations)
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
      ...(initialLimits === null ? {} : { initialData: initialLimits }),
      queryFn: ({ signal }) => fetchConnectLimits(workspaceSlug, signal),
    },
    queryClient,
  );
  useWorkspaceEvent(["contacts", "invitations"], () => void limits.refetch());
  const saving = useMutation(
    {
      mutationFn: (wanted: GuestLimits) =>
        updateConnectLimits(workspaceSlug, wanted),
    },
    queryClient,
  );
  const [draft, setDraft] = React.useState<GuestLimitsDraft | null>(null);
  const [news, setNews] = React.useState<GuestLimitsNews | null>(null);

  async function save() {
    if (draft === null || saving.isPending) return;
    setNews(null);
    const wanted = {
      maxContacts: Number(draft.maxContacts),
      maxPendingInvitations: Number(draft.maxPendingInvitations),
    };
    const outcome = await saving.mutateAsync(wanted);
    if (outcome.ok) {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, outcome.data);
    }
    const recorded = outcome.ok ? null : await limits.refetch();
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
      setDraft((before) => {
        const start =
          before ??
          (limits.data === undefined
            ? null
            : startGuestLimitsDraft(limits.data));
        return start === null ? null : { ...start, [name]: value };
      });
    },
    discard: () => {
      setNews(null);
      setDraft(null);
    },
    save,
  };
}
