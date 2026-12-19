"use client";

import type {
  CreateBillingCheckoutInputDto,
  GetBillingResponseDto,
  ListBillingPlansResponseDto,
} from "@nech/contracts/schemas";
import { Button, Card, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { canStartCheckout, dimensions } from "../../lib/billing-model";
import { formatQuotaAmount, formatQuotaLabel } from "./billing-api";

export function BillingPlansSection({
  view,
  plans,
  canManage,
  interval,
  setIntervalChoice,
  pending,
  onOpenBilling,
}: {
  readonly view: GetBillingResponseDto;
  readonly plans: ListBillingPlansResponseDto;
  readonly canManage: boolean;
  readonly interval: "month" | "year";
  readonly setIntervalChoice: (next: "month" | "year") => void;
  readonly pending: boolean;
  readonly onOpenBilling: (plan: CreateBillingCheckoutInputDto["plan"]) => void;
}) {
  return (
    <>
      <h2 className="text-lg font-semibold">Plans</h2>
      {canManage &&
        view.mode === "paid" &&
        plans.mode === "paid" &&
        view.hasLiveSubscription &&
        view.hasPaymentAccount && (
          <p className="text-sm">
            Use Manage payment to change your active subscription.
          </p>
        )}
      <Tabs
        value={interval}
        onValueChange={(v) => {
          if (v === "month" || v === "year") setIntervalChoice(v);
        }}
      >
        <TabsList aria-label="Billing interval">
          <TabsTab value="month">Month</TabsTab>
          <TabsTab value="year">Year</TabsTab>
        </TabsList>
        <TabsPanel value={interval} className="grid gap-4 pt-4 md:grid-cols-3">
          {plans.plans.map(
            ({ id, name, monthlyLabel, annualLabel, includedSeats, limits }) =>
              id === "beta" ? null : (
                <Card key={id} className="space-y-3 p-4">
                  <h3 className="font-semibold">{name}</h3>
                  <p>{interval === "month" ? monthlyLabel : annualLabel}</p>
                  <p>
                    {includedSeats === null
                      ? "Unlimited seats"
                      : includedSeats === 1
                        ? "1 seat"
                        : includedSeats + " seats"}
                  </p>
                  <ul className="space-y-1 text-sm">
                    {dimensions.map((d) => (
                      <li key={d}>
                        {formatQuotaAmount(d, limits[d])} {formatQuotaLabel(d)}
                      </li>
                    ))}
                  </ul>
                  {canStartCheckout(view, plans, canManage) && (
                    <Button
                      disabled={pending}
                      onClick={() => onOpenBilling(id)}
                    >
                      Choose plan
                    </Button>
                  )}
                </Card>
              ),
          )}
        </TabsPanel>
      </Tabs>
    </>
  );
}
