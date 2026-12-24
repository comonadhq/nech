"use client";

import {
  NECH_BRAND_NAME,
  NECH_ICON_PNG_PATH,
  NECH_OPERATOR_NAME,
  NECH_WEBSITE_URL,
} from "@nech/contracts";
import type * as React from "react";
import type { OAuthConsentState } from "./oauth-consent-types";
import { OAuthInvalidCard } from "./oauth-invalid-card";
import { OAuthReadyCard } from "./oauth-ready-card";
import { OAuthSignedOutCard } from "./oauth-signed-out-card";

export function OAuthConsentClient({
  state,
}: {
  readonly state: OAuthConsentState;
}): React.JSX.Element {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <img
            src={NECH_ICON_PNG_PATH}
            alt={`${NECH_BRAND_NAME} logo`}
            width={44}
            height={44}
            className="shrink-0"
          />
          <div className="space-y-0.5">
            <p className="text-base font-semibold text-ink">
              {NECH_BRAND_NAME}
            </p>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">
              Connect an AI
            </p>
            <p className="text-xs text-ink-muted">
              Operated by {NECH_OPERATOR_NAME} ·{" "}
              <a
                href={NECH_WEBSITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className="font-medium text-accent underline underline-offset-2 hover:text-accent-hover"
              >
                nech.ai
              </a>
            </p>
          </div>
        </div>

        {state.kind === "invalid" ? (
          <OAuthInvalidCard
            title={state.title}
            message={state.message}
            nextStep={state.nextStep}
          />
        ) : state.kind === "signed_out" ? (
          <OAuthSignedOutCard
            summary={state.summary}
            rawParams={state.rawParams}
          />
        ) : (
          <OAuthReadyCard state={state} />
        )}
      </div>
    </main>
  );
}
