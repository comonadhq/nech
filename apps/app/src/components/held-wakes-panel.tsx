"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Card, Button } from "@nech/ui";
import { createLatestRequestGuard } from "../lib/list-sync";
import {
  heldWakeKey,
  applyHeldWakesPage,
  appendHeldWakesPage,
  releaseHeldWake,
  type HeldWakesView,
} from "../lib/held-wakes-model";
import { workspaceRequest, governanceResponses } from "../lib/governance-model";
import { ConfirmAction, useWorkspaceEvent } from "./workspace-chrome";
import type { HeldWakeDto } from "@nech/contracts";
export function HeldWakesPanel({ workspaceSlug }: { workspaceSlug: string }) {
  const [guard] = useState(createLatestRequestGuard),
    generation = useRef(0);
  const [view, setView] = useState<HeldWakesView>({
    items: [],
    loadedGen: 0,
    released: new Set(),
    nextCursor: null,
  });
  const [notice, setNotice] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const load = useCallback(async () => {
    const gen = ++generation.current,
      ticket = guard.begin();
    setLoadingMore(false);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "deliveries/held?limit=200",
      undefined,
      ticket.signal,
    );
    if (!ticket.isLatest()) return;
    if (status === 200 && governanceResponses.listHeldWakes(data))
      setView((v) => applyHeldWakesPage(v, data, gen, generation.current));
    else setNotice("Could not load held wakes.");
  }, [guard, workspaceSlug]);
  async function loadMore() {
    const cursor = view.nextCursor;
    if (!cursor || loadingMore) return;
    const gen = ++generation.current,
      ticket = guard.begin();
    setLoadingMore(true);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "deliveries/held?" + new URLSearchParams({ limit: "200", cursor }),
      undefined,
      ticket.signal,
    );
    if (!ticket.isLatest()) return;
    setLoadingMore(false);
    if (status === 200 && governanceResponses.listHeldWakes(data))
      setView((v) => appendHeldWakesPage(v, data, gen, generation.current));
    else setNotice("Could not load more held wakes.");
  }
  useEffect(() => {
    void load();
    return guard.cancel;
  }, [guard, load]);
  useWorkspaceEvent(["held-wakes"], () => void load());
  async function release({ connectionId, conversationId }: HeldWakeDto) {
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "deliveries/held/release",
      { connectionId, conversationId },
    );
    if (status !== 200 || !governanceResponses.releaseHeldWake(data)) {
      setNotice("Release failed.");
      return;
    }
    setView((v) =>
      releaseHeldWake(v, heldWakeKey({ connectionId, conversationId }), data),
    );
    setNotice("Release result: " + data.outcome);
    await load();
  }
  return (
    <section className="space-y-4 py-6">
      <h2 className="text-lg font-semibold">Held wakes</h2>
      <Button onClick={() => void load()}>Refresh held wakes</Button>
      <p aria-live="polite">{notice}</p>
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
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          {loadingMore ? "Loading more…" : "Load more held wakes"}
        </Button>
      ) : null}
    </section>
  );
}
