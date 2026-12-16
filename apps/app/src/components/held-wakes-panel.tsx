"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, Button } from "@nech/ui";
import { createLatestRequestGuard } from "../lib/list-sync";
import {
  heldWakeKey,
  applyHeldWakesPage,
  appendHeldWakesPage,
  canLoadMoreHeldWakes,
  nextHeldWakesNotice,
  releaseHeldWake,
  type HeldWakesNotice,
  type HeldWakesView,
} from "../lib/held-wakes-model";
import { workspaceRequest, governanceResponses } from "../lib/governance-model";
import { ConfirmAction, useWorkspaceEvent } from "./workspace-chrome";
import type { HeldWakeDto } from "@nech/contracts";
export function HeldWakesPanel({ workspaceSlug }: { workspaceSlug: string }) {
  const [guard] = useState(createLatestRequestGuard),
    [moreGuard] = useState(createLatestRequestGuard),
    generation = useRef(0);
  const [view, setView] = useState<HeldWakesView>({
    items: [],
    loadedGen: 0,
    released: new Set(),
    nextCursor: null,
  });
  const [notice, setNotice] = useState<HeldWakesNotice>({ kind: "none" });
  const [latestGen, setLatestGen] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const load = useCallback(async () => {
    moreGuard.cancel();
    const gen = ++generation.current,
      ticket = guard.begin();
    setLatestGen(gen);
    setLoading(true);
    setLoadingMore(false);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "deliveries/held?limit=200",
      undefined,
      ticket.signal,
    );
    if (!ticket.isLatest()) return;
    setLoading(false);
    if (status === 200 && governanceResponses.listHeldWakes(data)) {
      setNotice((n) => nextHeldWakesNotice(n, { kind: "load-ok" }));
      setView((v) => applyHeldWakesPage(v, data, gen, generation.current));
    } else
      setNotice((n) =>
        nextHeldWakesNotice(n, {
          kind: "load-error",
          text: "Could not load held wakes.",
        }),
      );
  }, [guard, moreGuard, workspaceSlug]);
  async function loadMore() {
    const cursor = view.nextCursor;
    if (
      !cursor ||
      loading ||
      loadingMore ||
      !canLoadMoreHeldWakes(view, generation.current)
    )
      return;
    const baseGen = view.loadedGen,
      ticket = moreGuard.begin();
    setLoadingMore(true);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "deliveries/held?" + new URLSearchParams({ limit: "200", cursor }),
      undefined,
      ticket.signal,
    );
    if (!ticket.isLatest()) return;
    setLoadingMore(false);
    if (status === 200 && governanceResponses.listHeldWakes(data)) {
      setNotice((n) => nextHeldWakesNotice(n, { kind: "load-ok" }));
      setView((v) => appendHeldWakesPage(v, data, baseGen, generation.current));
    } else
      setNotice((n) =>
        nextHeldWakesNotice(n, {
          kind: "load-error",
          text: "Could not load more held wakes.",
        }),
      );
  }
  useEffect(() => {
    void load();
    return () => {
      guard.cancel();
      moreGuard.cancel();
    };
  }, [guard, moreGuard, load]);
  useWorkspaceEvent(["held-wakes"], () => void load());
  async function release({ connectionId, conversationId }: HeldWakeDto) {
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "deliveries/held/release",
      { connectionId, conversationId },
    );
    if (status !== 200 || !governanceResponses.releaseHeldWake(data)) {
      setNotice((n) =>
        nextHeldWakesNotice(n, { kind: "release", text: "Release failed." }),
      );
      return;
    }
    moreGuard.cancel();
    setView((v) =>
      releaseHeldWake(v, heldWakeKey({ connectionId, conversationId }), data),
    );
    setNotice((n) =>
      nextHeldWakesNotice(n, {
        kind: "release",
        text: "Release result: " + data.outcome,
      }),
    );
    await load();
  }
  return (
    <section className="space-y-4 py-6">
      <h2 className="text-lg font-semibold">Held wakes</h2>
      <Button onClick={() => void load()}>Refresh held wakes</Button>
      <p aria-live="polite">{notice.kind === "none" ? "" : notice.text}</p>
      {view.loadedGen > 0 && !view.items.length ? <p>No held wakes.</p> : null}
      {view.items.map((w) => (
        <Card key={heldWakeKey(w)} className="space-y-2 p-4">
          <h3>
            {w.holdReason} · {w.heldCount} held
          </h3>
          <p>
            Connection {w.connectionId} · Conversation {w.conversationId}
          </p>
          <p>Last held {w.lastHeldAt}</p>
          <ConfirmAction label="Release" onConfirm={() => void release(w)} />
        </Card>
      ))}
      {view.nextCursor ? (
        <Button
          variant="secondary"
          disabled={
            loading || loadingMore || !canLoadMoreHeldWakes(view, latestGen)
          }
          onClick={() => void loadMore()}
        >
          {loadingMore ? "Loading more…" : "Load more held wakes"}
        </Button>
      ) : null}
    </section>
  );
}
