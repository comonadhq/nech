export const CREDENTIAL_PURPOSES = {
  email: ["resend_api_key", "resend_webhook_secret", "reply_token_key"],
  telegram: ["telegram_bot_token", "telegram_secret_token", "reply_token_key"],
} as const;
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
