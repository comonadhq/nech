"use client";

import type { PolicyRulesDto } from "@nech/contracts";
import { Card } from "@nech/ui";
import type * as React from "react";
import { minutesToClock } from "../../lib/governance-model";

export function EffectivePolicyCard({
  effective,
}: {
  readonly effective: PolicyRulesDto | null;
}): React.JSX.Element {
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-lg font-semibold">Effective Policy</h2>
      {effective ? (
        <dl>
          {Object.entries(effective).map(([name, value]) => (
            <div
              key={name}
              className="flex justify-between gap-4 border-b py-2"
            >
              <dt>{name}</dt>
              <dd>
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
      ) : (
        <p>Select a conversation.</p>
      )}
    </Card>
  );
}
