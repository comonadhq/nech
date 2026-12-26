"use client";

import type { GetRetentionResponseDto } from "@nech/contracts/schemas";
import { Button, Input, Label } from "@nech/ui";
import { retentionBound } from "../../lib/compliance-model";
import {
  listDeletedForGood,
  RETENTION_WINDOWS,
} from "../../lib/retention-change";
import { DangerQuestion } from "./danger-question";
import type { RetentionSave } from "./use-retention-save";

export function RetentionTabPanel({
  retention,
  change,
  busy,
  onSave,
}: {
  readonly retention: GetRetentionResponseDto;
  readonly change: RetentionSave;
  readonly busy: boolean;
  readonly onSave: (mayDelete: boolean) => void;
}) {
  const { question } = change;
  return (
    <div className="space-y-3">
      <p>Plan: {retention.plan}</p>
      {RETENTION_WINDOWS.map((k) => {
        const b = retentionBound(retention.bounds[k]);
        return (
          <Label key={k}>
            {k} ({b?.min} to {b?.max} days)
            <Input
              type="number"
              min={b?.min}
              max={b?.max}
              readOnly={change.isRunning}
              value={change.readText(k)}
              onChange={(e) => change.type(k, e.target.value)}
            />
          </Label>
        );
      })}
      <Button
        disabled={busy && !change.isRunning}
        data-pending={change.isRunning ? "" : undefined}
        onKeyDown={(event) => {
          if (event.repeat) event.preventDefault();
        }}
        onClick={() => {
          if (change.mayStart()) onSave(false);
        }}
      >
        Save retention
      </Button>
      <DangerQuestion
        isOpen={question !== null}
        title="Delete older data for good?"
        text="Nech starts in about one minute, and nobody can bring this data back."
        keepLabel="Keep the data"
        dangerLabel="Delete and save"
        isRunning={busy}
        onKeep={change.close}
        onConfirm={() => onSave(true)}
      >
        <ul className="list-disc space-y-1 pl-5">
          {(question === null
            ? []
            : listDeletedForGood(question.fields, question.values)
          ).map((words) => (
            <li key={words}>{words}</li>
          ))}
        </ul>
      </DangerQuestion>
    </div>
  );
}
