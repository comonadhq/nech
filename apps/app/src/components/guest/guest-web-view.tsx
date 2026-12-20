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
    title: "No active guest session",
    body: "Open a valid Nech Share Link (/connect/{token}) and redeem it to start a temporary guest session.",
  },
  revoked: {
    title: "Guest access revoked",
    body: "A channel owner or workspace admin ended this guest session. All credentials have been cleared from this browser.",
  },
  blocked: {
    title: "Guest access blocked",
    body: "A workspace admin blocked this external contact. All credentials have been cleared from this browser.",
  },
  expired: {
    title: "Share link expired",
    body: "This temporary Share Link reached its hard expiry deadline. Ask the channel owner for a new link if you need more time.",
  },
  replaced: {
    title: "Session replaced in another tab",
    body: "Another Share Link was redeemed in this browser, replacing the guest session bound to this tab. Close this tab or reload to switch to the newer session.",
  },
  logged_out: {
    title: "Guest session ended",
    body: "You ended this guest session and cleared the encrypted browser cookie.",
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
                <span>Reload with newer session</span>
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
