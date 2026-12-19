"use client";

import type {
  CreateBillingCheckoutInputDto,
  GetBillingResponseDto,
  ListBillingPlansResponseDto,
} from "@nech/contracts/schemas";
import { Alert, Badge, Button, Separator } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useOptionalQueryClient } from "../providers";
import { billingStatusText, openBillingSession } from "./billing-api";
import { BillingPlansSection } from "./billing-plans-section";
import { BillingQuotaCard } from "./billing-quota-card";

export interface BillingClientProps {
  readonly workspaceSlug: string;
  readonly view: GetBillingResponseDto;
  readonly plans: ListBillingPlansResponseDto;
  readonly canManage: boolean;
  readonly checkoutResult: string | null;
}

export function BillingClient({
  workspaceSlug,
  view,
  plans,
  canManage,
  checkoutResult,
}: BillingClientProps) {
  const queryClient = useOptionalQueryClient();
  const [interval, setIntervalChoice] = useState<"month" | "year">("month");
  const keys = useRef(new Map<string, string>());
  const [error, setError] = useState("");

  const billingMutation = useMutation(
    {
      mutationFn: (input: {
        readonly identity: string;
        readonly action: "checkout" | "portal";
        readonly payload:
          | {
              readonly plan: CreateBillingCheckoutInputDto["plan"];
              readonly interval: "month" | "year";
            }
          | Readonly<Record<string, never>>;
        readonly idempotencyKey: string;
      }) =>
        openBillingSession({
          workspaceSlug,
          action: input.action,
          payload: input.payload,
          idempotencyKey: input.idempotencyKey,
          origin: window.location.origin,
        }).then((outcome) => ({ outcome, identity: input.identity })),
      onSuccess: ({ outcome, identity }) => {
        if (outcome.kind === "redirect") {
          keys.current.delete(identity);
          window.location.assign(outcome.url);
        } else {
          setError(outcome.message);
        }
      },
    },
    queryClient,
  );

  function openBilling(plan?: CreateBillingCheckoutInputDto["plan"]) {
    if (billingMutation.isPending) return;
    const action = plan ? "checkout" : "portal";
    const payload = plan ? { plan, interval } : {};
    const identity = JSON.stringify([workspaceSlug, action, payload]);
    const idempotencyKey = keys.current.get(identity) ?? crypto.randomUUID();
    keys.current.set(identity, idempotencyKey);
    setError("");
    billingMutation.mutate({ identity, action, payload, idempotencyKey });
  }

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 overflow-y-auto p-6 text-ink">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Billing</h1>
        <Badge>
          {plans.plans.find((p) => p.id === view.plan)?.name ?? view.plan}
        </Badge>
        {canManage && view.hasPaymentAccount && (
          <Button
            disabled={billingMutation.isPending}
            onClick={() => openBilling()}
          >
            Manage payment
          </Button>
        )}
      </div>
      <Alert>{billingStatusText(view)}</Alert>
      {checkoutResult === "success" && (
        <Alert>
          Checkout finished. The plan changes when the payment provider confirms
          it.
        </Alert>
      )}
      {checkoutResult === "cancel" && <Alert>Checkout canceled.</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
      <BillingQuotaCard quotas={view.quotas} />
      <Separator />
      <BillingPlansSection
        view={view}
        plans={plans}
        canManage={canManage}
        interval={interval}
        setIntervalChoice={setIntervalChoice}
        pending={billingMutation.isPending}
        onOpenBilling={(plan) => openBilling(plan)}
      />
    </section>
  );
}
