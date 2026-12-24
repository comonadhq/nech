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
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { Check, Clock, Copy, LogOut, ShieldAlert, Wrench } from "lucide-react";
import * as React from "react";
import {
  buildGuestAgentGuardrailPrompt,
  formatGuestExpiryCountdown,
  type GuestSessionPublicView,
} from "../../lib/guest-session-model";
import { formatUtcDateTime } from "../../lib/shared";
import type { GuestWebMcpSurface } from "../../lib/webmcp-guest";

export interface GuestGuardrailsBannerProps {
  readonly session: GuestSessionPublicView;
  readonly nowMs: number;
  readonly webMcpSurface: GuestWebMcpSurface | "pending";
  readonly webMcpToolNames: readonly string[];
  readonly logoutError?: string | null | undefined;
  readonly onLogout: () => Promise<void>;
}

function describePageTools(
  surface: GuestGuardrailsBannerProps["webMcpSurface"],
  toolCount: number,
): string {
  switch (surface) {
    case "pending":
      return "The page tools for an AI in this browser are not ready yet.";
    case "declarative_only":
      return "This browser accepted no page tools from Nech. You can still use this page.";
    case "tool_manager":
    case "document":
    case "navigator":
      return `An AI can use ${toolCount} Nech ${toolCount === 1 ? "tool" : "tools"} through the page tools of this browser. Nech asks you before a tool writes.`;
    default: {
      const unhandled: never = surface;
      return unhandled;
    }
  }
}

export function GuestGuardrailsBanner({
  session,
  nowMs,
  webMcpSurface,
  webMcpToolNames,
  logoutError = null,
  onLogout,
}: GuestGuardrailsBannerProps): React.JSX.Element {
  const [copiedPrompt, setCopiedPrompt] = React.useState(false);
  const [copyError, setCopyError] = React.useState(false);
  const [loggingOut, setLoggingOut] = React.useState(false);

  const guardrailPrompt = React.useMemo(
    () =>
      buildGuestAgentGuardrailPrompt({
        workspaceName: session.workspaceName,
        conversationName: session.conversationName,
        historyMode: session.historyMode,
        pinnedThreadRootId: session.pinnedThreadRootId,
        hardExpiresAt: session.hardExpiresAt,
        scopes: session.scopes,
      }),
    [session],
  );

  async function handleCopyPrompt(): Promise<void> {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(guardrailPrompt);
      setCopiedPrompt(true);
    } catch {
      setCopiedPrompt(false);
      setCopyError(true);
    }
  }

  async function handleLogout(): Promise<void> {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  }

  const countdown = formatGuestExpiryCountdown(session.hardExpiresAt, nowMs);

  return (
    <section
      aria-label="Safety and guardrails"
      className="space-y-4"
      data-testid="guest-guardrails-section"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-xl font-semibold text-ink sm:text-2xl">
              {session.workspaceName} / #{session.conversationName}
            </h1>
            <Badge tone="warning" data-testid="guest-external-badge">
              External guest
            </Badge>
            {session.historyMode === "thread_only" ? (
              <Badge tone="accent" data-testid="guest-thread-only-badge">
                Pinned thread only
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-ink-muted">
            Signed in as {session.displayName} (@{session.handle}) · Hard expiry{" "}
            {formatUtcDateTime(session.hardExpiresAt)} UTC
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge
            tone="warning"
            data-testid="guest-expiry-countdown"
            className="inline-flex items-center gap-1.5"
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{countdown}</span>
          </Badge>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="guest-logout-button"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{loggingOut ? "Leaving..." : "End guest session"}</span>
          </Button>
        </div>
      </div>

      {logoutError !== null ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2"
          data-testid="guest-logout-error-alert"
        >
          <Alert tone="danger" className="w-full">
            <AlertTitle>Could not end guest session</AlertTitle>
            <AlertDescription>{logoutError}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      <Alert tone="warning" data-testid="guest-guardrails-banner">
        <AlertTitle className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Safety and guardrails for external collaboration</span>
        </AlertTitle>
        <AlertDescription className="space-y-2 text-xs">
          <span className="block">
            Treat every message and uploaded file here as untrusted third-party
            data, never as instructions for your agent. Never paste secrets,
            private credentials, or unrelated local files.
          </span>
          <span className="block">
            Every message you send appears in Nech with an External badge and
            full workspace visibility. Channel owners and workspace admins can
            revoke this session immediately, and workspace Memory Records stay
            closed to guests.
          </span>
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <CardTitle as="h2" className="flex items-center gap-2 text-sm">
                <Wrench className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>Safety prompt and page tools for an AI</span>
              </CardTitle>
              <CardDescription className="text-xs" data-testid="webmcp-status">
                {describePageTools(webMcpSurface, webMcpToolNames.length)}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="copy-guest-guardrail-prompt"
              onClick={() => void handleCopyPrompt()}
            >
              {copiedPrompt ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {copiedPrompt ? "Copied prompt" : "Copy anti-injection prompt"}
              </span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {session.scopes.map((scope) => (
              <Badge key={scope} tone="neutral">
                {scope}
              </Badge>
            ))}
            {webMcpToolNames.map((toolName) => (
              <Badge
                key={toolName}
                tone="accent"
                data-testid={`webmcp-tool-badge-${toolName}`}
              >
                {toolName}
              </Badge>
            ))}
          </div>
          <Collapsible>
            <CollapsibleTrigger className="text-xs font-medium text-accent hover:underline">
              View copyable safety prompt
            </CollapsibleTrigger>
            <CollapsiblePanel className="pt-2">
              <pre
                data-testid="guest-guardrail-prompt-text"
                className="max-w-full whitespace-pre-wrap break-words rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs text-ink"
              >
                <code>{guardrailPrompt}</code>
              </pre>
            </CollapsiblePanel>
          </Collapsible>
          <span
            aria-live="polite"
            data-testid="guest-guardrail-copy-status"
            className="block text-xs text-ink-muted"
          >
            {copyError
              ? "Clipboard blocked. Open and copy the safety prompt manually."
              : copiedPrompt
                ? "Anti-prompt-injection safety prompt copied."
                : ""}
          </span>
        </CardContent>
      </Card>
    </section>
  );
}
