"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { RealtimeStreamLoopHandle } from "../../lib/realtime-client";
import { tabPerson } from "../../lib/tab-person";
import {
  repeatSignOut,
  submitSignOut,
  type SignOutOutcome,
} from "../auth/auth-api";
import { useClearUnsent, type SessionEnd } from "../providers";

export type Session = "open" | "ending" | "ended";

export function useSession(
  stream: React.RefObject<RealtimeStreamLoopHandle | null>,
): {
  readonly session: Session;
  readonly streamTurn: number;
  readonly end: (how: SessionEnd) => void;
  readonly signOut: () => Promise<SignOutOutcome>;
} {
  const queryClient = useQueryClient();
  const clearUnsent = useClearUnsent();
  const clearRef = React.useRef(clearUnsent);
  clearRef.current = clearUnsent;
  const [session, setSession] = React.useState<Session>("open");
  const [streamTurn, setStreamTurn] = React.useState(0);
  const end = React.useCallback(
    (how: SessionEnd) => {
      if (how === "ended" && tabPerson.mayBeSignedOut()) void repeatSignOut();
      tabPerson.signOut();
      setSession("ended");
      clearRef.current(how);
      queryClient.clear();
      window.location.assign("/login");
    },
    [queryClient],
  );
  return {
    session,
    streamTurn,
    end,
    signOut: async () => {
      stream.current?.stop();
      setSession("ending");
      await queryClient.cancelQueries();
      const running = submitSignOut();
      tabPerson.startSignOut(running.then((outcome) => outcome === "out"));
      const outcome = await running;
      if (outcome === "out") {
        end("signed-out");
        return outcome;
      }
      setSession("open");
      setStreamTurn((turn) => turn + 1);
      void queryClient.invalidateQueries({
        predicate: ({ state }) => state.data === undefined,
      });
      return outcome;
    },
  };
}
