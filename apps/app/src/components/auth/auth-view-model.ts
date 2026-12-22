import { isAllowedBillingRedirect } from "../../lib/billing-model";
import { sanitizeReturnUrl } from "../../lib/return-url";

export interface SafeRedirectIdempotencyInput {
  readonly billingUrl: string;
  readonly origin: string;
  readonly rawReturnUrl: string | null | undefined;
  readonly previousFingerprint: string | null;
  readonly previousKey: string | null;
  readonly nextFingerprint: string;
  readonly freshKey: string;
  readonly succeeded: boolean;
}

export interface SafeRedirectIdempotencyState {
  readonly billingRedirectAllowed: boolean;
  readonly safeReturnPath: string;
  readonly activeKey: string;
  readonly retainedKeyAfterOutcome: string | null;
}

export interface WorkspaceAttemptKeyInput {
  readonly previousFingerprint: string | null;
  readonly previousKey: string | null;
  readonly nextFingerprint: string;
  readonly freshKey: string;
}

export function resolveWorkspaceAttemptKey(
  input: WorkspaceAttemptKeyInput,
): string {
  return input.previousKey !== null &&
    input.previousFingerprint === input.nextFingerprint
    ? input.previousKey
    : input.freshKey;
}

export function resolveSafeRedirectAndIdempotency(
  input: SafeRedirectIdempotencyInput,
): SafeRedirectIdempotencyState {
  const billingRedirectAllowed = isAllowedBillingRedirect(
    input.billingUrl,
    input.origin,
  );
  const safeReturnPath = sanitizeReturnUrl(input.rawReturnUrl);
  const activeKey = resolveWorkspaceAttemptKey({
    previousFingerprint: input.previousFingerprint,
    previousKey: input.previousKey,
    nextFingerprint: input.nextFingerprint,
    freshKey: input.freshKey,
  });
  const retainedKeyAfterOutcome = input.succeeded ? null : activeKey;
  return {
    billingRedirectAllowed,
    safeReturnPath,
    activeKey,
    retainedKeyAfterOutcome,
  };
}

export { slugifyWorkspaceName } from "@nech/contracts";
