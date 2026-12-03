import type { Result } from "@nech/auth";
import {
  verifyBoundProviderWebhook,
  type VerifiedProviderWebhook,
  type VerifyWebhookParams,
  type WebhookVerificationError,
} from "./webhook";

export function verifyGrokWebhook(
  params: VerifyWebhookParams,
): Result<VerifiedProviderWebhook, WebhookVerificationError> {
  return verifyBoundProviderWebhook(params, "grok", "grok.message.received");
}
