import { ADAPTER_ACCOUNT_KEPT, ADAPTER_KIND_ACTIVE } from "@nech/contracts";
import { describeCredentialRefusal } from "../../lib/adapters-model";
import {
  governanceResponses,
  workspaceRequest,
} from "../../lib/governance-model";
import { isRecord } from "../../lib/shared";

export type AdapterCredentialOutcome =
  | { readonly kind: "saved"; readonly outcome: string }
  | { readonly kind: "error"; readonly message: string };

export async function saveAdapterCredential(
  workspaceSlug: string,
  adapterId: string,
  purpose: string,
  secret: string,
): Promise<AdapterCredentialOutcome> {
  const { data, status } = await workspaceRequest(
    workspaceSlug,
    "adapters/" + adapterId + "/credentials",
    { purpose, secret },
  );
  if (status === 200 && governanceResponses.setAdapterCredential(data)) {
    return { kind: "saved", outcome: data.outcome };
  }
  return { kind: "error", message: describeCredentialRefusal(status, purpose) };
}

export type AdapterSaveOutcome =
  | { readonly kind: "saved" }
  | { readonly kind: "refused"; readonly message: string };

export async function saveAdapterSettings(
  workspaceSlug: string,
  body: {
    readonly adapterId: string | null;
    readonly expectedVersion: number;
    readonly kind: string;
    readonly settings: Readonly<Record<string, unknown>>;
  },
): Promise<AdapterSaveOutcome> {
  const { status, data } = await workspaceRequest(
    workspaceSlug,
    "adapters",
    body,
  );
  if (status === 200 && governanceResponses.setAdapter(data)) {
    return { kind: "saved" };
  }
  if (status !== 409)
    return { kind: "refused", message: "Check the adapter settings." };
  const answer =
    isRecord(data) && isRecord(data.error) ? data.error.message : undefined;
  return {
    kind: "refused",
    message:
      [ADAPTER_ACCOUNT_KEPT, ADAPTER_KIND_ACTIVE].find(
        (text) => text === answer,
      ) ?? "Adapter changed. Reload before saving.",
  };
}

export type AdapterBindingOutcome =
  | {
      readonly kind: "link-code";
      readonly code: string;
      readonly expiresAt: string;
    }
  | { readonly kind: "updated" }
  | { readonly kind: "not-found" }
  | { readonly kind: "error" };

export async function submitAdapterBindingAction(
  workspaceSlug: string,
  path: string,
  body: unknown,
): Promise<AdapterBindingOutcome> {
  const { status, data } = await workspaceRequest(workspaceSlug, path, body);
  if (status !== 200) {
    return status === 404 ? { kind: "not-found" } : { kind: "error" };
  }
  if (governanceResponses.createMyAdapterLinkCode(data)) {
    return { kind: "link-code", code: data.code, expiresAt: data.expiresAt };
  }
  return { kind: "updated" };
}
