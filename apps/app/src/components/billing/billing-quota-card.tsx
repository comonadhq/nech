"use client";

import type { GetBillingResponseDto } from "@nech/contracts/schemas";
import { Badge, Card } from "@nech/ui";
import { formatQuotaAmount, formatQuotaLabel } from "./billing-api";

export function BillingQuotaCard({
  quotas,
}: {
  readonly quotas: GetBillingResponseDto["quotas"];
}) {
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-lg font-semibold">Usage</h2>
      <dl className="space-y-3">
        {quotas.map(({ dimension, used, limit }) => (
          <div key={dimension} className="flex flex-wrap justify-between gap-2">
            <dt className="first-letter:uppercase">
              {formatQuotaLabel(dimension)}
            </dt>
            <dd className="flex gap-2 tabular-nums">
              <span>
                {formatQuotaAmount(dimension, used)} /{" "}
                {formatQuotaAmount(dimension, limit)}
              </span>
              {used >= limit && <Badge>Limit reached</Badge>}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
