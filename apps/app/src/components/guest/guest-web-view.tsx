"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import { RefreshCw, ShieldOff } from "lucide-react";
import type * as React from "react";
import { GuestArtefactsPanel } from "./guest-artefacts-panel";
import { GuestConfirmDialog } from "./guest-confirm-dialog";
import { GuestGuardrailsBanner } from "./guest-guardrails-banner";
import { GuestMessagesPanel } from "./guest-messages-panel";
import { useGuestSession, type GuestTerminalReason } from "./use-guest-session";

const TERMINAL_COPY: Readonly<
  Record<GuestTerminalReason, { readonly title: string; readonly body: string }>
> = {
  missing: {
    title: "You are not in a chat",
    body: "To join, open the link that you got. A link works one time. If you used yours, ask the person who sent it for a new one.",
  },
  revoked: {
    title: "Your access to this chat has ended",
    body: "This happens when a manager stops or renews your access, or when you leave in another tab. To come back, ask the person who sent your link for a new one.",
  },
  blocked: {
    title: "An admin blocked your access",
    body: "Only an admin can remove the block. Ask the person who sent your link what to do.",
  },
  expired: {
    title: "Your access time is over",
    body: "To come back, ask the person who sent your link for a new one.",
  },
  replaced: {
    title: "You opened a newer link in this browser",
    body: "A browser holds one guest chat at a time. Open the newer chat here, or close this tab.",
  },
  logged_out: {
    title: "You left the chat",
    body: "To come back, ask the person who sent your link for a new one.",
  },
};

export function GuestWebView(): React.JSX.Element {
  const guest = useGuestSession();

  if (guest.loading || (guest.bootNotice !== null && guest.session === null)) {
    return (
      <main
        className="mx-auto max-w-xl space-y-4 px-4 py-10 sm:px-6"
        data-testid="guest-loading-state"
      >
        <p className="text-sm text-ink-muted">Loading guest session...</p>
        {guest.bootNotice !== null ? (
          <div className="space-y-3" data-testid="guest-boot-retry-alert">
            <Alert tone="warning">
              <AlertTitle>Temporary connection issue</AlertTitle>
              <AlertDescription>{guest.bootNotice}</AlertDescription>
            </Alert>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={guest.retryBoot}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry now</span>
            </Button>
          </div>
        ) : null}
      </main>
    );
  }

  if (guest.terminal !== null || guest.session === null) {
    const copy = TERMINAL_COPY[guest.terminal ?? "missing"];
    return (
      <main
        className="mx-auto max-w-xl px-4 py-12 sm:px-6"
        data-testid="guest-terminal-state"
        data-terminal-reason={guest.terminal ?? "missing"}
      >
        <Card>
          <CardHeader>
            <CardTitle as="h1" className="flex items-center gap-2 text-lg">
              <ShieldOff className="h-5 w-5 text-danger" aria-hidden="true" />
              <span>{copy.title}</span>
            </CardTitle>
            <CardDescription>{copy.body}</CardDescription>
          </CardHeader>
          <CardContent>
            {guest.terminal === "replaced" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => window.location.reload()}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open the newer chat</span>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main
      className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6"
      data-testid="guest-web-view"
    >
      <GuestGuardrailsBanner
        session={guest.session}
        nowMs={guest.nowMs}
        webMcpSurface={guest.webMcpSurface}
        webMcpToolNames={guest.webMcpToolNames}
        logoutError={guest.logoutError}
        onLogout={guest.logout}
      />

      {guest.session.state === "pending_approval" ? (
        <Alert tone="warning" data-testid="guest-pending-approval-alert">
          <AlertTitle>Waiting for channel manager approval</AlertTitle>
          <AlertDescription>
            Your temporary guest request is queued. This page checks
            automatically until approval or hard expiry.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
            <Badge
              tone={guest.streamStatus === "connected" ? "success" : "neutral"}
              data-testid="guest-stream-status"
            >
              {guest.streamStatus === "connected"
                ? "Live updates connected"
                : "Syncing updates"}
            </Badge>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={guest.refresh}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>

          <GuestMessagesPanel
            session={guest.session}
            messages={guest.messages}
            pinnedRoot={guest.pinnedRoot}
            activeThreadRootId={guest.activeThreadRootId}
            loading={guest.loadingFeed}
            sending={guest.sendingMessage}
            error={guest.feedError}
            attachableArtefacts={guest.artefacts}
            onSelectThread={guest.selectThread}
            onSendMessage={guest.sendMessage}
          />

          <GuestArtefactsPanel
            session={guest.session}
            artefacts={guest.artefacts}
            loading={guest.loadingArtefacts}
            uploading={guest.uploadingArtefact}
            error={guest.artefactError}
            onUpload={guest.uploadArtefact}
          />
        </>
      )}

      <GuestConfirmDialog
        request={guest.pendingConfirm}
        onDecision={guest.handleConfirmDecision}
      />
    </main>
  );
}
