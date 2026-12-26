"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import type { HeldFilesState } from "../../lib/held-files";
import { useOptionalWorkspaceId } from "../providers";
import { fetchHeldFiles } from "./pending-answers-api";

export function useWasInView(
  isWatched: boolean,
  isAskedFor: boolean,
): {
  readonly placeRef: React.RefObject<HTMLElement | null>;
  readonly wasInView: boolean;
} {
  const placeRef = React.useRef<HTMLElement>(null);
  const [wasInView, setWasInView] = React.useState(isAskedFor);
  if (isAskedFor && !wasInView) setWasInView(true);
  React.useEffect(() => {
    const place = placeRef.current;
    if (!isWatched || wasInView || place === null) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting))
        setWasInView(true);
    });
    observer.observe(place);
    return () => observer.disconnect();
  }, [isWatched, wasInView]);
  return { placeRef, wasInView };
}

export interface HeldFilesRead {
  readonly state: HeldFilesState;
  readonly readAgain: () => void;
}

export function useHeldFiles({
  workspaceSlug,
  heldTextId,
  hasFiles,
  isOpened,
}: {
  readonly workspaceSlug: string;
  readonly heldTextId: string;
  readonly hasFiles: boolean;
  readonly isOpened: boolean;
}): HeldFilesRead {
  const workspace = useOptionalWorkspaceId() ?? workspaceSlug;
  const openingId = React.useId();
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["held-files", workspace, heldTextId, openingId],
    enabled: hasFiles && isOpened,
    retry: false,
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    queryFn: ({ signal }) => fetchHeldFiles(workspaceSlug, heldTextId, signal),
  });
  const readAgain = () => void refetch();
  if (!hasFiles) return { state: { kind: "none" }, readAgain };
  if (isFetching || (data === undefined && !isError))
    return { state: { kind: "loading" }, readAgain };
  return {
    state:
      data === undefined || data.files.length === 0
        ? { kind: "failed" }
        : { kind: "there", files: data.files },
    readAgain,
  };
}
