import type { Result } from "@nech/auth";
import {
  verifyBoundProviderWebhook,
  type VerifiedProviderWebhook,
  type VerifyWebhookParams,
  type WebhookVerificationError,
} from "./webhook";

export function verifyChatGptWebhook(
  params: VerifyWebhookParams,
): Result<VerifiedProviderWebhook, WebhookVerificationError> {
  return verifyBoundProviderWebhook(params, "chatgpt", "mcp.message.created");
}
