"use client";

import * as React from "react";
import {
  SENT_HASH,
  stateAfterLook,
  stateAfterUpload,
  uploadTokenOf,
  type UploadPageState,
} from "../../lib/upload-address";
import { lookAtUploadAddress, sendFile } from "../../lib/upload-address-client";

const LOOK_AGAIN_MS = 5_000;
const LONGEST_WATCH_MS = 60_000;

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

const START: UploadPageState = { kind: "loading" };

export interface UploadAddressPage {
  readonly state: UploadPageState;
  readonly send: (file: File) => void;
  readonly lookAgain: () => void;
}

export function useUploadAddress(apiOrigin: string): UploadAddressPage {
  const hash = React.useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => null,
  );
  const secret = React.useRef<string | null>(null);
  const sentSecret = React.useRef<string | null>(null);
  const work = React.useRef(new AbortController());
  const [state, setState] = React.useState<UploadPageState>(START);

  const look = React.useCallback(async () => {
    const token = secret.current;
    if (token === null) return;
    const { signal } = work.current;
    const answer = await lookAtUploadAddress(apiOrigin, token, signal);
    if (!signal.aborted) setState(stateAfterLook(answer));
  }, [apiOrigin]);

  React.useEffect(() => {
    if (hash === null) return;
    const token = uploadTokenOf(hash);
    if (
      hash === SENT_HASH &&
      secret.current !== null &&
      secret.current === sentSecret.current
    )
      return;
    work.current.abort();
    work.current = new AbortController();
    secret.current = token;
    if (hash === SENT_HASH) {
      setState({ kind: "sent_before" });
      return;
    }
    if (token === null) {
      setState({ kind: "no_link" });
      return;
    }
    setState(START);
    void look();
  }, [hash, look]);

  React.useEffect(() => () => work.current.abort(), []);

  const isWatched =
    state.kind === "stored" &&
    state.address.state === "checking" &&
    state.isStillWatched;
  React.useEffect(() => {
    if (!isWatched) return;
    const { signal } = work.current;
    const end = performance.now() + LONGEST_WATCH_MS;
    const timer = setInterval(async () => {
      const token = secret.current;
      if (token === null) return;
      const next = stateAfterLook(
        await lookAtUploadAddress(apiOrigin, token, signal),
      );
      if (signal.aborted) return;
      if (next.kind === "stored" && next.address.state !== "checking")
        setState((now) => ({
          ...next,
          isSentHere: now.kind === "stored" && now.isSentHere,
        }));
      else if (performance.now() >= end || next.kind === "ended")
        setState((now) =>
          now.kind === "stored" ? { ...now, isStillWatched: false } : now,
        );
    }, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [apiOrigin, isWatched]);

  const send = async (file: File) => {
    const token = secret.current;
    if (token === null || state.kind !== "open") return;
    const { address } = state;
    const { signal } = work.current;
    const showPercent = (percent: number) =>
      setState({ kind: "sending", address, filename: file.name, percent });
    showPercent(0);
    const answer = await sendFile(apiOrigin, token, file, showPercent, signal);
    if (signal.aborted) return;
    const next = stateAfterUpload(state, file, answer);
    if (next.kind === "stored") {
      sentSecret.current = token;
      window.history.replaceState(
        null,
        "",
        window.location.pathname + SENT_HASH,
      );
    }
    setState(next);
  };

  return {
    state,
    send: (file) => void send(file),
    lookAgain: () => {
      setState(START);
      void look();
    },
  };
}
