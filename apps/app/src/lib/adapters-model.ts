import { ADAPTER_ACCOUNT_KEPT } from "@nech/contracts";

export const CREDENTIAL_PURPOSES = {
  email: ["resend_api_key", "resend_webhook_secret", "reply_token_key"],
  telegram: ["telegram_bot_token", "reply_token_key"],
} as const;
export const LINK_READERS = {
  email:
    "The person who controls this mail account can read the Messages that Nech sends you here.",
  telegram:
    "The person who controls this bot can read the Messages that Nech sends you here. This person can also change what you see, and can possibly answer in your name.",
} as const;
export function describeCredentialRefusal(
  status: number | null,
  purpose: string,
): string {
  switch (status) {
    case 400:
      return purpose === "reply_token_key"
        ? "Nech did not save this key. Make a random key of 16 to 512 bytes yourself and try again."
        : "Nech did not save this secret. Copy the whole present secret from the provider and try again.";
    case 409:
      return ADAPTER_ACCOUNT_KEPT;
    case 503:
      return "The provider or Nech did not answer. Try again.";
    default:
      return "Credential update failed.";
  }
}
export type CredentialForm =
  | { readonly kind: "idle" }
  | { readonly kind: "saving"; readonly purpose: string }
  | {
      readonly kind: "saved";
      readonly purpose: string;
      readonly outcome: string;
    }
  | {
      readonly kind: "error";
      readonly purpose: string;
      readonly message: string;
    };
export type LinkCodeView =
  | { readonly kind: "closed" }
  | {
      readonly kind: "showing";
      readonly code: string;
      readonly expiresAt: string;
    };
