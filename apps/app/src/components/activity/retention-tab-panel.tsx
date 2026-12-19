"use client";

import type { GetRetentionResponseDto } from "@nech/contracts/schemas";
import { Button, Input, Label } from "@nech/ui";
import { retentionBound } from "../../lib/compliance-model";

export const RETENTION_WINDOWS: readonly (keyof Pick<
  GetRetentionResponseDto,
  | "revokedBlobRetentionDays"
  | "deletedMessageRetentionDays"
  | "aiUsageRetentionDays"
  | "auditRetentionDays"
>)[] = [
  "revokedBlobRetentionDays",
  "deletedMessageRetentionDays",
  "aiUsageRetentionDays",
  "auditRetentionDays",
];

export function RetentionTabPanel({
  retention,
  draft,
  setDraft,
  busy,
  onSave,
}: {
  readonly retention: GetRetentionResponseDto;
  readonly draft: Readonly<Record<string, string>>;
  readonly setDraft: (next: Readonly<Record<string, string>>) => void;
  readonly busy: boolean;
  readonly onSave: () => Promise<void>;
}) {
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
              value={draft[k] ?? ""}
              onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
            />
          </Label>
        );
      })}
      <Button disabled={busy} onClick={() => void onSave()}>
        Save retention
      </Button>
    </div>
  );
}
