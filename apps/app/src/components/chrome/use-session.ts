"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { RealtimeStreamLoopHandle } from "../../lib/realtime-client";
import { submitSignOut } from "../auth/auth-api";
import { useClearUnsent } from "../providers";

export type Session = "open" | "ending" | "ended";

export function useSession(
  stream: React.RefObject<RealtimeStreamLoopHandle | null>,
): {
  readonly session: Session;
  readonly streamTurn: number;
  readonly end: () => void;
  readonly signOut: () => Promise<boolean>;
} {
  const queryClient = useQueryClient();
  const clearUnsent = useClearUnsent();
  const clearRef = React.useRef(clearUnsent);
  clearRef.current = clearUnsent;
  const [session, setSession] = React.useState<Session>("open");
  const [streamTurn, setStreamTurn] = React.useState(0);
  const end = React.useCallback(() => {
    setSession("ended");
    clearRef.current();
    queryClient.clear();
    window.location.assign("/login");
  }, [queryClient]);
  return {
    session,
    streamTurn,
    end,
    signOut: async () => {
      stream.current?.stop();
      setSession("ending");
      await queryClient.cancelQueries();
      if (await submitSignOut()) {
        end();
        return true;
      }
      setSession("open");
      setStreamTurn((turn) => turn + 1);
      void queryClient.invalidateQueries({
        predicate: ({ state }) => state.data === undefined,
      });
      return false;
    },
  };
}
