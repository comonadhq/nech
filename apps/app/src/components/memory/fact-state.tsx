"use client";

import type { MemoryRecordDto } from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import { useWorkspaceChrome } from "../workspace-chrome";
import {
  canConfirmFact,
  confirmRefusalText,
  factStateText,
  type Fact,
} from "./fact-text";
import { submitMemoryAction } from "./memory-api";

export function FactState({
  record,
  fact,
  onConfirmed,
  onStale,
  onWrong,
}: {
  readonly record: MemoryRecordDto;
  readonly fact: Fact;
  readonly onConfirmed: () => void;
  readonly onStale: () => void;
  readonly onWrong: () => void;
}): React.JSX.Element {
  const { workspaceSlug } = useWorkspaceChrome();
  const attempt = React.useRef<{
    readonly version: number;
    readonly key: string;
  } | null>(null);
  const confirming = useMutation({
    mutationFn: (version: number) => {
      if (attempt.current?.version !== version)
        attempt.current = { version, key: crypto.randomUUID() };
      return submitMemoryAction({
        workspaceSlug,
        memoryId: record.id,
        fields: { action: "confirm", expectedVersion: version },
        idempotencyKey: attempt.current.key,
      });
    },
    onSuccess: (outcome) => {
      if (outcome.ok) onConfirmed();
      else if (outcome.status === 404 || outcome.status === 409) onStale();
    },
  });
  const refusal = confirming.data?.ok === false ? confirming.data : null;
  const other = fact.doesNotAgreeWith;
  return (
    <div className="space-y-3" data-testid="fact-state">
      <p className="text-sm text-ink-muted">
        {factStateText(fact, record, Date.now())}
      </p>
      {other === null ? null : (
        <Alert tone="warning">
          <p>
            This does not agree with a different fact:{" "}
            {showHiddenCharacters(other.text ?? "No text")}
          </p>
          <p>Reason: {showHiddenCharacters(other.reason)}</p>
        </Alert>
      )}
      {canConfirmFact(record) ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={confirming.isPending}
            onClick={() => confirming.mutate(record.currentVersion)}
          >
            Still correct
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={confirming.isPending}
            onClick={onWrong}
          >
            This is wrong
          </Button>
        </div>
      ) : null}
      {refusal === null ? null : (
        <Alert tone="danger">{confirmRefusalText(refusal)}</Alert>
      )}
    </div>
  );
}
