"use client";

import type { MemoryRecordDto } from "@nech/contracts";
import { Button } from "@nech/ui";
import * as React from "react";
import { parseListMemoriesResponse } from "../../lib/m5-client-model";
import {
  MultiChoice,
  useWorkspaceEvent,
  useWorkspaceList,
} from "../workspace-chrome";
import {
  canSubmitHandoffPinReview,
  reconcilePinReviewAfterChange,
} from "./handoffs-model";

interface HandoffMemoryPinsFieldProps {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly creating: boolean;
  readonly pins: readonly MemoryRecordDto[];
  readonly pinReview: readonly MemoryRecordDto[] | null;
  readonly onPinsChange: (next: readonly MemoryRecordDto[]) => void;
  readonly onUpdatePinReview: (next: readonly MemoryRecordDto[]) => void;
  readonly onResolvePinReview: (resolved: readonly MemoryRecordDto[]) => void;
}

export function HandoffMemoryPinsField({
  workspaceSlug,
  conversationId,
  creating,
  pins,
  pinReview,
  onPinsChange,
  onUpdatePinReview,
  onResolvePinReview,
}: HandoffMemoryPinsFieldProps): React.JSX.Element {
  const base = `/api/workspaces/${workspaceSlug}/memories`;
  const parsePins = React.useCallback((raw: unknown) => {
    const page = parseListMemoriesResponse(raw);
    return page && { rows: page.records, next: page.nextCursor };
  }, []);
  const shared = useWorkspaceList<MemoryRecordDto>(
    `${base}?scope=workspace&statuses=active`,
    parsePins,
    (item) => item.id,
  );
  const local = useWorkspaceList<MemoryRecordDto>(
    conversationId
      ? `${base}?scope=conversation&statuses=active&conversationId=${conversationId}`
      : null,
    parsePins,
    (item) => item.id,
  );

  useWorkspaceEvent(["memory"], () => {
    void shared.reload();
    void local.reload();
  });

  const options = [...local.rows, ...shared.rows];
  const canResolvePins = canSubmitHandoffPinReview({
    pinCount: pins.length,
    availableReviewCount: pinReview?.length ?? 0,
    reviewActive: pinReview !== null,
  });

  return (
    <div className="space-y-2 md:col-span-2">
      <MultiChoice
        label="Pin active memories"
        options={options.map((record) => ({
          id: record.id,
          label: `${record.title} · ${record.scope} · v${record.currentVersion}`,
        }))}
        limit={20}
        values={pins.map((item) => item.id)}
        onChange={(ids) => {
          if (creating) return;
          const next = ids.flatMap((id) => {
            const record =
              pins.find((item) => item.id === id) ??
              options.find((item) => item.id === id);
            return record ? [record] : [];
          });
          onPinsChange(next);
          if (pinReview !== null) {
            onUpdatePinReview(
              reconcilePinReviewAfterChange(pins, next, pinReview),
            );
          }
        }}
      />
      {shared.more ? (
        <Button type="button" onClick={shared.more}>
          More workspace memories
        </Button>
      ) : null}
      {local.more ? (
        <Button type="button" onClick={local.more}>
          More conversation memories
        </Button>
      ) : null}
      {shared.error || local.error}
      {pinReview !== null ? (
        <>
          {pins.map((pin) => {
            const latest = pinReview.find((item) => item.id === pin.id);
            return (
              <p key={pin.id}>
                {pin.title} ·{" "}
                {latest === undefined
                  ? "Unavailable"
                  : pin.currentVersion === latest.currentVersion
                    ? "Current"
                    : `Stale · version ${pin.currentVersion} to ${latest.currentVersion}`}
              </p>
            );
          })}
          <Button
            type="button"
            disabled={!canResolvePins}
            onClick={() => onResolvePinReview(pinReview)}
          >
            Review and save again
          </Button>
        </>
      ) : null}
    </div>
  );
}
