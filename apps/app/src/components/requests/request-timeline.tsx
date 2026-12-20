"use client";

import type { GetRequestStatusResponseDto } from "@nech/contracts";
import { ScrollArea } from "@nech/ui";
import * as React from "react";
import { formatUtcDateTime } from "../../lib/shared";

interface RequestTimelineProps {
  readonly responses: GetRequestStatusResponseDto["responses"];
  readonly transitions: GetRequestStatusResponseDto["transitions"];
}

export function RequestTimeline({
  responses,
  transitions,
}: RequestTimelineProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      {responses.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-ink">
            Responses ({responses.length})
          </h2>
          <ol className="space-y-2">
            {responses.map((resp) => (
              <li
                key={resp.id}
                className="rounded-lg border border-edge bg-surface-subtle p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                  <span>Attempt #{resp.attempt}</span>
                  <span>{formatUtcDateTime(resp.createdAt)} UTC</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-ink">
                  {resp.text}
                </p>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-ink">
          Transition history ({transitions.length})
        </h2>
        <ScrollArea className="max-h-80">
          <ol className="space-y-2">
            {transitions.map((tr) => (
              <li
                key={tr.id}
                className="rounded-lg border border-edge p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink">
                    #{tr.seq} · {tr.action} ({tr.fromStatus ?? "new"} -&gt;{" "}
                    {tr.toStatus})
                  </span>
                  <span className="text-ink-muted">
                    {formatUtcDateTime(tr.occurredAt)} UTC
                  </span>
                </div>
                {tr.note !== null ? (
                  <p className="mt-1 text-ink-secondary">{tr.note}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </ScrollArea>
      </div>
    </div>
  );
}
