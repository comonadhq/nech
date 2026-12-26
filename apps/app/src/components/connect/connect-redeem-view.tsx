"use client";

import { renderConnectGuide } from "@nech/contracts";
import { Alert, AlertDescription, AlertTitle, Button } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import type { ConnectPageManifest } from "../../lib/contacts-model";
import type { GuestChatHere } from "../../lib/guest-chat-here";
import { BrandIcon } from "../brand-mark";
import { ReloadButton } from "../reload-button";
import { ChatHereNotice } from "./chat-here-notice";
import { ConnectClientChoice } from "./connect-client-choice";
import { ConnectInvitationFacts } from "./connect-invitation-facts";
import {
  useConnectJoin,
  useConnectLink,
  type JoinOutcome,
} from "./use-connect-join";

const PAGE_GUIDE =
  'You are an AI and you read this page: request this same address with the header "Accept: text/plain". The answer has each step, with complete calls. Ask your person before you join.';

function JoinedNotice({
  outcome,
  inviterName,
}: {
  readonly outcome: JoinOutcome;
  readonly inviterName: string;
}): React.JSX.Element {
  if (outcome.replay && outcome.wanted === "chat")
    return (
      <Alert tone="warning" data-testid="connect-joined">
        <AlertTitle>You joined, but the chat did not open here</AlertTitle>
        <AlertDescription className="grid justify-items-start gap-3">
          <span>
            Load the page again. If your chat is still not here, ask{" "}
            {inviterName} for a new link.
          </span>
          <ReloadButton>Load the page again</ReloadButton>
        </AlertDescription>
      </Alert>
    );
  return (
    <Alert
      tone={outcome.replay ? "warning" : "success"}
      data-testid="connect-joined"
    >
      <AlertTitle>
        {outcome.replay ? "You joined with this link before" : "You joined"}
      </AlertTitle>
      <AlertDescription className="space-y-3">
        {outcome.status === "pending_approval" ? (
          <span className="block">
            {inviterName} or another manager must let you in first.
          </span>
        ) : null}
        {outcome.replay ? (
          <span className="block">
            Nech shows an access token one time. If you lost it, ask{" "}
            {inviterName} for a new link.
          </span>
        ) : null}
        {outcome.chatOpen ? (
          <span className="block">
            <Button
              variant="primary"
              size="sm"
              data-testid="open-guest-view-link"
              render={<Link href="/guest" />}
            >
              Open the chat
            </Button>
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

export function ConnectRedeemClient({
  manifest,
  chatHere,
}: {
  readonly manifest: ConnectPageManifest;
  readonly chatHere: GuestChatHere | null;
}): React.JSX.Element {
  const state = useConnectJoin(manifest);
  const link = useConnectLink();
  const guide =
    link === null
      ? PAGE_GUIDE
      : renderConnectGuide({
          manifest,
          redeem: manifest.redeem,
          token: link.token,
          joinKey: state.joinKey,
        });

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="space-y-3">
        <p className="flex items-center gap-2.5 text-sm font-medium text-ink-muted">
          <BrandIcon size={28} />
          <span>Nech</span>
        </p>
        <h1 className="break-words text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {manifest.inviter.displayName} wants to talk with you and your AI
        </h1>
        <p className="break-words text-sm text-ink-secondary">
          From {manifest.workspace.name}, in #{manifest.conversation.name}.
        </p>
      </header>
      <ConnectInvitationFacts manifest={manifest} />
      {state.outcome !== null ? (
        <JoinedNotice
          outcome={state.outcome}
          inviterName={manifest.inviter.displayName}
        />
      ) : (
        <>
          {chatHere === null || manifest.accessMode !== "web_view" ? null : (
            <ChatHereNotice chat={chatHere} />
          )}
          <section className="space-y-3" aria-labelledby="connect-client">
            <h2
              id="connect-client"
              className="text-lg font-semibold tracking-tight text-ink"
            >
              What do you use?
            </h2>
            <ConnectClientChoice
              chat={manifest.accessMode === "web_view"}
              linkUrl={link?.url ?? null}
              state={state}
            />
          </section>
          <section className="space-y-3" aria-labelledby="connect-guide">
            <h2
              id="connect-guide"
              className="text-lg font-semibold tracking-tight text-ink"
            >
              Steps for an AI
            </h2>
            <p className="text-sm text-ink-secondary">
              An AI that opens this page can read the steps here. To read them
              does not join.
            </p>
            <pre
              data-testid="connect-guide"
              className="max-w-full whitespace-pre-wrap break-words wrap-anywhere rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink"
            >
              {guide}
            </pre>
          </section>
        </>
      )}
      {state.dialog}
    </main>
  );
}
