"use client";
import { useRef, useState } from "react";
import type {
  GetBillingResponseDto,
  ListBillingPlansResponseDto,
  CreateBillingCheckoutInputDto,
} from "@nech/contracts/schemas";
import {
  Alert,
  Badge,
  Button,
  Card,
  Separator,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
} from "@nech/ui";
import {
  canStartCheckout,
  dimensions,
  isAllowedBillingRedirect,
  parseBillingRedirect,
} from "../lib/billing-model";
import { readJsonSafe } from "../lib/shared";

function statusText(view: GetBillingResponseDto) {
  if (!view.writable)
    return "Read-only. Reads, downloads, and revocations still work.";
  switch (view.status) {
    case "beta_active":
      return "Free during beta";
    case "trialing":
      return "Trial ends " + view.trialEndsAt?.slice(0, 10);
    case "past_due":
      return "Payment failed. Writes stop on " + view.graceEndsAt?.slice(0, 10);
    case "active":
      return "Subscription active";
    case "expired":
    case "canceled":
      return "Read-only";
    default:
      return view.status satisfies never;
  }
}
function amount(dimension: string, n: number) {
  if (dimension === "storage")
    return n % 1073741824 === 0
      ? n / 1073741824 + " GB"
      : n.toLocaleString("en-US") + " bytes";
  return n.toLocaleString("en-US");
}
function label(dimension: string) {
  return dimension === "ai_tokens"
    ? "monthly AI tokens"
    : dimension.replaceAll("_", " ");
}
export function BillingClient({
  workspaceSlug,
  view,
  plans,
  canManage,
  checkoutResult,
}: {
  workspaceSlug: string;
  view: GetBillingResponseDto;
  plans: ListBillingPlansResponseDto;
  canManage: boolean;
  checkoutResult: string | null;
}) {
  const [interval, setIntervalChoice] = useState<"month" | "year">("month");
  const keys = useRef(new Map<string, string>());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function openBilling(plan?: CreateBillingCheckoutInputDto["plan"]) {
    const action = plan ? "checkout" : "portal";
    const payload = plan ? { plan, interval } : {};
    const identity = JSON.stringify([workspaceSlug, action, payload]);
    const idempotencyKey = keys.current.get(identity) ?? crypto.randomUUID();
    keys.current.set(identity, idempotencyKey);
    setPending(true);
    setError("");
    try {
      const response = await fetch(
        "/api/workspaces/" + workspaceSlug + "/billing/" + action,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...payload, idempotencyKey }),
          redirect: "error",
        },
      );
      const result = parseBillingRedirect(await readJsonSafe(response));
      if (
        !response.ok ||
        !result ||
        !isAllowedBillingRedirect(result.url, window.location.origin)
      ) {
        setError("Cannot open billing. Try again.");
        return;
      }
      keys.current.delete(identity);
      window.location.assign(result.url);
    } catch {
      setError("Cannot reach billing. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 overflow-y-auto p-6 text-ink">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Billing</h1>
        <Badge>
          {plans.plans.find((p) => p.id === view.plan)?.name ?? view.plan}
        </Badge>
        {canManage && view.hasPaymentAccount && (
          <Button disabled={pending} onClick={() => openBilling()}>
            Manage payment
          </Button>
        )}
      </div>
      <Alert>{statusText(view)}</Alert>
      {checkoutResult === "success" && (
        <Alert>
          Checkout finished. The plan changes when the payment provider confirms
          it.
        </Alert>
      )}
      {checkoutResult === "cancel" && <Alert>Checkout canceled.</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Usage</h2>
        <dl className="space-y-3">
          {view.quotas.map(({ dimension, used, limit }) => (
            <div
              key={dimension}
              className="flex flex-wrap justify-between gap-2"
            >
              <dt className="first-letter:uppercase">{label(dimension)}</dt>
              <dd className="flex gap-2 tabular-nums">
                <span>
                  {amount(dimension, used)} / {amount(dimension, limit)}
                </span>
                {used >= limit && <Badge>Limit reached</Badge>}
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      <Separator />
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
                        {amount(d, limits[d])} {label(d)}
                      </li>
                    ))}
                  </ul>
                  {canStartCheckout(view, plans, canManage) && (
                    <Button disabled={pending} onClick={() => openBilling(id)}>
                      Choose plan
                    </Button>
                  )}
                </Card>
              ),
          )}
        </TabsPanel>
      </Tabs>
    </section>
  );
}
