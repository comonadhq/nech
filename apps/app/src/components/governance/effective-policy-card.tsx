"use client";

import type { PolicyRulesDto } from "@nech/contracts";
import { Alert, AlertDescription, Button, Card } from "@nech/ui";
import type * as React from "react";
import { minutesToClock } from "../../lib/governance-model";

export function EffectivePolicyCard({
  effective,
  problem,
  retry,
}: {
  readonly effective: PolicyRulesDto | null;
  readonly problem: string | null;
  readonly retry: (() => void) | null;
}): React.JSX.Element {
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-lg font-semibold">Effective Policy</h2>
      {effective ? (
        <dl>
          {Object.entries(effective).map(([name, value]) => (
            <div
              key={name}
              className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-edge py-2"
            >
              <dt className="break-words">{name}</dt>
              <dd className="break-words text-right">
                {name === "quietWindows"
                  ? effective.quietWindows
                      .map(
                        (w) =>
                          minutesToClock(w.startMinute) +
                          " to " +
                          minutesToClock(w.endMinute) +
                          " UTC",
                      )
                      .join(", ") || "None"
                  : String(value ?? "Unlimited")}
              </dd>
            </div>
          ))}
        </dl>
      ) : problem && retry ? (
        <Alert tone="danger">
          <AlertDescription>{problem}</AlertDescription>
          <Button variant="secondary" onClick={retry}>
            Try again
          </Button>
        </Alert>
      ) : (
        <p>{problem ?? "Select a conversation."}</p>
      )}
    </Card>
  );
}
