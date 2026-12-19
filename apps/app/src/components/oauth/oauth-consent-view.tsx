"use client";

import { KeyRound } from "lucide-react";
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
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-card">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold uppercase tracking-widest text-accent">
            Nech MCP OAuth 2.1
          </p>
        </div>

        {state.kind === "invalid" ? (
          <OAuthInvalidCard title={state.title} message={state.message} />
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
