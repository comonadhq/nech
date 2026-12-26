"use client";

import { Alert, AlertDescription, AlertTitle, Badge, Button } from "@nech/ui";
import { RefreshCw } from "lucide-react";
import * as React from "react";
import { useFocusAfterAct } from "../people/guest-focus";
import { useAskBeforeLoss } from "../use-ask-before-loss";
import {
  EMPTY_UPLOAD,
  GuestArtefactsPanel,
  hasUploadContent,
} from "./guest-artefacts-panel";
import { GuestConfirmDialog } from "./guest-confirm-dialog";
import { GuestEnd } from "./guest-end";
import { GuestGuardrailsBanner } from "./guest-guardrails-banner";
import { GuestMessagesPanel } from "./guest-messages-panel";
import { useGuestSession } from "./use-guest-session";

export function GuestWebView(): React.JSX.Element {
  const guest = useGuestSession();
  const [draft, setDraft] = React.useState("");
  const [upload, setUpload] = React.useState(EMPTY_UPLOAD);
  const endRef = useFocusAfterAct(guest.session !== null, guest.terminal ?? "");
  const hasText = draft.trim() !== "" && guest.terminal !== "logged_out";
  const hasFile = guest.session !== null && hasUploadContent(upload);
  useAskBeforeLoss(() => hasText || hasFile);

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
    return (
      <GuestEnd
        ref={endRef}
        reason={guest.terminal ?? "missing"}
        keptText={hasText ? draft : ""}
      />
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
        unsent={{ hasText, hasFile }}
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
            draft={draft}
            attachableArtefacts={guest.artefacts}
            onDraftChange={setDraft}
            onSelectThread={guest.selectThread}
            onSendMessage={guest.sendMessage}
          />

          <GuestArtefactsPanel
            session={guest.session}
            artefacts={guest.artefacts}
            loading={guest.loadingArtefacts}
            uploading={guest.uploadingArtefact}
            error={guest.artefactError}
            draft={upload}
            onDraftChange={setUpload}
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
