import type {
  CreateBillingCheckoutInputDto,
  GetBillingResponseDto,
} from "@nech/contracts/schemas";
import {
  isAllowedBillingRedirect,
  parseBillingRedirect,
} from "../../lib/billing-model";
import { readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export function billingStatusText(view: GetBillingResponseDto): string {
  if (!view.writable) {
    return "Read-only. Reads, downloads, and revocations still work.";
  }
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

export function formatQuotaAmount(dimension: string, n: number): string {
  if (dimension === "storage") {
    return n % 1073741824 === 0
      ? n / 1073741824 + " GB"
      : n.toLocaleString("en-US") + " bytes";
  }
  return n.toLocaleString("en-US");
}

export function formatQuotaLabel(dimension: string): string {
  return dimension === "ai_tokens"
    ? "monthly AI tokens"
    : dimension.replaceAll("_", " ");
}

export type BillingSessionOutcome =
  | { readonly kind: "redirect"; readonly url: string }
  | { readonly kind: "error"; readonly message: string };

export async function openBillingSession(input: {
  readonly workspaceSlug: string;
  readonly action: "checkout" | "portal";
  readonly payload:
    | {
        readonly plan: CreateBillingCheckoutInputDto["plan"];
        readonly interval: "month" | "year";
      }
    | Readonly<Record<string, never>>;
  readonly idempotencyKey: string;
  readonly origin: string;
}): Promise<BillingSessionOutcome> {
  try {
    const response = await fetchWorkspaceApi(
      "/api/workspaces/" + input.workspaceSlug + "/billing/" + input.action,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...input.payload,
          idempotencyKey: input.idempotencyKey,
        }),
        redirect: "error",
      },
    );
    const result = parseBillingRedirect(await readJsonSafe(response));
    if (
      !response.ok ||
      !result ||
      !isAllowedBillingRedirect(result.url, input.origin)
    ) {
      return { kind: "error", message: "Cannot open billing. Try again." };
    }
    return { kind: "redirect", url: result.url };
  } catch {
    return {
      kind: "error",
      message: "Cannot reach billing. Check your connection and try again.",
    };
  }
}
