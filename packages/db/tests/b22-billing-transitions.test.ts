import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { parseWorkspaceId } from "@nech/auth";
import {
  nextBillingState,
  type BillingSnapshot,
  type StripeBillingFact,
} from "../../protocols/src/stripe";
import {
  applyBillingWebhookEvent,
  type BillingWebhookInput,
} from "../src/billing";
import { fixture, must, first } from "./b17-schema-counts.test";

const prices = {
  plans: {
    personal: { month: "p", year: "py" },
    team: { month: "t", year: "ty" },
    business: { month: "b", year: "by" },
  },
  seats: {
    team: { month: "ts", year: "tsy" },
    business: { month: "bs", year: "bsy" },
  },
};
test("[control:b22-webhook-monotonic] 200 seeded event orders agree with the Stripe transition rules", () =>
  fixture(async ({ admin, db }) => {
    let seed = 2201;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const suffix = randomUUID().replaceAll("-", "");
    await Promise.all(
      Array.from({ length: 4 }, async (_, lane) => {
        for (let i = lane; i < 200; i += 4) {
          const ws = must(parseWorkspaceId(randomUUID()));
          await admin`insert into public.workspaces(id,slug,name) values(${ws},${"billing-" + ws},'Transitions')`;
          const key = suffix + String(i) + "x";
          const customerId = "cus_" + key;
          let state: BillingSnapshot = {
            customerId: null,
            plan: "beta",
            status: "beta_active",
            seats: 1,
            subscriptionId: null,
            subscriptionCreatedSec: null,
            interval: null,
            trialEndsAtSec: null,
            currentPeriodEndSec: null,
            graceEndsAtSec: null,
            cursor: null,
            retiredSubscriptionIds: new Set(),
          };
          const order = [0, 1, 2, 3, 4]
            .map((n) => ({ n, rank: random() }))
            .sort((a, b) => a.rank - b.rank);
          const seen = new Set<string>();
          const stale: string[] = [];
          for (const { n } of [...order, ...order.slice(0, 1), { n: 5 }]) {
            const eventId = "evt_" + key + String(n);
            const old = n === 0 || n === 4;
            const createdSec = 1800000000 + (n === 4 ? 4 : n === 3 ? 0 : 1);
            const common = {
              eventId,
              createdSec,
              workspaceId: ws,
              customerId: n === 5 ? "cus_other" : customerId,
              subscriptionId: "sub_" + key + (old ? "a" : "b"),
              subscriptionCreatedSec: old ? 1700000000 : 1700000010,
              livemode: false,
              currentPeriodEndSec: null,
            };
            const stripeStatus = n === 2 ? "past_due" : "active";
            const fact: StripeBillingFact =
              n === 4
                ? { ...common, kind: "subscription_deleted" }
                : {
                    ...common,
                    kind: "subscription_changed",
                    eventType: "customer.subscription.updated",
                    stripeStatus,
                    items: [{ priceId: old ? "p" : "t", quantity: 1 }],
                    trialEndSec: null,
                  };
            const base = {
              ...common,
              eventCreated: new Date(createdSec * 1000),
              subscriptionCreated: new Date(
                common.subscriptionCreatedSec * 1000,
              ),
              trialEndsAt: null,
              currentPeriodEnd: null,
              payloadSha256: "a".repeat(64),
            };
            const input: BillingWebhookInput =
              fact.kind === "subscription_deleted"
                ? {
                    ...base,
                    kind: "deletion",
                    eventType: "customer.subscription.deleted",
                    plan: null,
                    status: "canceled",
                    seats: null,
                  }
                : {
                    ...base,
                    kind: "subscription",
                    eventType: fact.eventType,
                    plan: old ? "personal" : "team",
                    status: stripeStatus,
                    seats: old ? 1 : 5,
                  };
            const change = nextBillingState(state, fact, prices);
            const expected = seen.has(eventId)
              ? "duplicate"
              : change.kind === "apply"
                ? "applied"
                : change.kind === "stale"
                  ? "stale"
                  : change.reason === "foreign_subscription"
                    ? "customer_mismatch"
                    : "ignored";
            expect(must(await applyBillingWebhookEvent(db, input))).toBe(
              expected,
            );
            if (expected === "stale") stale.push(eventId);
            if (expected === "applied" && change.kind === "apply")
              state = change.next;
            else if (
              expected === "ignored" &&
              change.kind === "ignore" &&
              change.next !== undefined
            )
              state = change.next;
            seen.add(eventId);
          }
          expect(
            first(
              await admin`select plan,status,extract(epoch from grace_ends_at)::int as grace,stripe_subscription_id as subscription from public.billing_subscriptions where workspace_id=${ws}`,
            ),
          ).toEqual({
            plan: state.plan,
            status: state.status,
            grace: state.graceEndsAtSec,
            subscription: state.subscriptionId,
          });
          expect(
            (
              await admin`select metadata->>'eventId' as id from public.audit_events where workspace_id=${ws} and event_type='billing.webhook_stale' order by id`
            ).map((row) => row.id),
          ).toEqual(stale.sort());
        }
      }),
    );
  }));
