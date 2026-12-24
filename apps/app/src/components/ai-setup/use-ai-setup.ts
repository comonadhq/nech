import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { AiSetupSnapshot } from "./ai-setup-model";
import {
  aiSetupQueryOptions,
  sendTestQuestionAgain,
  type AiSetupSession,
} from "./ai-setup-session";

export interface AiSetupState {
  readonly snapshot: AiSetupSnapshot | null;
  readonly pollFailed: boolean;
  readonly sendAgain: () => void;
  readonly restart: () => void;
}

export function useAiSetup({
  workspaceSlug,
  open,
}: Pick<AiSetupSession, "workspaceSlug" | "open">): AiSetupState {
  const client = useQueryClient();
  const [session, setSession] = React.useState(0);
  const openedAtMsRef = React.useRef<number | null>(null);
  const setup: AiSetupSession = {
    workspaceSlug,
    session,
    open,
    readOpenedAtMs: () => (openedAtMsRef.current ??= Date.now()),
  };
  const query = useQuery(aiSetupQueryOptions(setup));
  return {
    snapshot: query.data ?? null,
    pollFailed:
      query.isError || (query.isPending && query.errorUpdateCount > 0),
    sendAgain: () => void sendTestQuestionAgain(client, setup),
    restart: () => {
      openedAtMsRef.current = null;
      setSession((current) => current + 1);
    },
  };
}
