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
import { Check, Clock, Copy, ShieldAlert, Wrench } from "lucide-react";
import * as React from "react";
import {
  buildGuestAgentGuardrailPrompt,
  formatGuestExpiryCountdown,
  type GuestSessionPublicView,
} from "../../lib/guest-session-model";
import { formatUtcDateTime } from "../../lib/shared";
import {
  GUEST_TOOL_TITLES,
  type GuestWebMcpSurface,
} from "../../lib/webmcp-guest";
import { describeShareScope } from "../contacts/share-model";
import { BrandIcon } from "../brand-mark";
import { GuestLeave, type UnsentParts } from "./guest-leave";
import type { LeaveFailure } from "./use-guest-session";

export interface GuestGuardrailsBannerProps {
  readonly session: GuestSessionPublicView;
  readonly files?: React.ReactNode;
  readonly actions?: React.ReactNode;
  readonly nowMs: number;
  readonly webMcpSurface: GuestWebMcpSurface | "pending";
  readonly webMcpToolNames: readonly string[];
  readonly unsent: UnsentParts;
  readonly logoutError?: LeaveFailure | null | undefined;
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
  files,
  actions,
  nowMs,
  webMcpSurface,
  webMcpToolNames,
  unsent,
  logoutError = null,
  onLogout,
}: GuestGuardrailsBannerProps): React.JSX.Element {
  const countdown = formatGuestExpiryCountdown(session.hardExpiresAt, nowMs);

  const [panel, setPanel] = React.useState<"rules" | "files" | null>(null);
  const failure =
    logoutError !== null ? (
      <div
        className="col-span-full flex flex-wrap items-center justify-between gap-2"
        data-testid="guest-logout-error-alert"
      >
        <Alert tone="danger" className="w-full">
          <AlertTitle>{logoutError.title}</AlertTitle>
          <AlertDescription>{logoutError.text}</AlertDescription>
        </Alert>
      </div>
    ) : null;
  if (session.state === "active")
    return (
      <>
        <header
          data-testid="guest-guardrails-section"
          className="col-span-full shrink-0 border-b border-edge bg-surface px-3 py-1 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-3 lg:px-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <BrandIcon size={24} />
              <h1
                className="min-w-0 truncate text-sm font-semibold"
                title={
                  session.workspaceName + " / #" + session.conversationName
                }
              >
                #{session.conversationName}
                <span className="hidden sm:inline">
                  {" "}
                  in {session.workspaceName}
                </span>
              </h1>
              <Badge tone="warning" data-testid="guest-external-badge">
                Guest
              </Badge>
              {session.historyMode === "thread_only" ? (
                <Badge
                  className="hidden sm:inline-flex"
                  tone="accent"
                  data-testid="guest-thread-only-badge"
                >
                  One thread only
                </Badge>
              ) : null}
            </div>
            <div className="hidden min-w-0 items-center gap-3 lg:flex">
              <span className="truncate text-xs text-ink-muted">
                {session.displayName}
              </span>
              <span
                className="shrink-0 text-xs text-ink-secondary"
                data-testid="guest-expiry-countdown"
              >
                {countdown}
              </span>
            </div>
            <GuestLeave session={session} unsent={unsent} onLeave={onLogout} />
          </div>
          <div className="flex flex-wrap items-center justify-between">
            <Button
              size="lg"
              type="button"
              variant="ghost"
              className="lg:hidden"
              aria-expanded={panel === "rules"}
              aria-controls="guest-rules"
              onClick={() => setPanel(panel === "rules" ? null : "rules")}
            >
              Before you write
            </Button>
            {files ? (
              <Button
                size="lg"
                variant="ghost"
                type="button"
                className="lg:hidden"
                aria-expanded={panel === "files"}
                aria-controls="guest-files"
                onClick={() => setPanel(panel === "files" ? null : "files")}
              >
                Files
              </Button>
            ) : null}
            {actions}
          </div>
          {failure}
        </header>
        <aside
          aria-label="About this chat"
          className={`${panel === null ? "hidden" : "block"} max-h-[42%] overflow-y-auto overscroll-contain border-edge p-3 lg:col-start-2 lg:row-start-2 lg:block lg:max-h-none lg:border-l`}
        >
          <div
            id="guest-rules"
            className={`${panel === "rules" ? "block" : "hidden"} space-y-3 lg:block`}
          >
            <p className="wrap-anywhere text-xs text-ink-secondary">
              You are here as {session.displayName} in {session.workspaceName}.
              Your access ends on {formatUtcDateTime(session.hardExpiresAt)}{" "}
              UTC.
            </p>
            <ActiveGuardrails
              session={session}
              webMcpSurface={webMcpSurface}
              webMcpToolNames={webMcpToolNames}
            />
          </div>
          <div
            id="guest-files"
            className={`${panel === "files" ? "block" : "hidden"} lg:mt-3 lg:block`}
          >
            {files}
          </div>
        </aside>
      </>
    );
  return (
    <section
      aria-label="This chat"
      className="space-y-4"
      data-testid="guest-guardrails-section"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="min-w-0 wrap-anywhere text-xl font-semibold text-ink sm:text-2xl">
              {session.workspaceName} / #{session.conversationName}
            </h1>
            <Badge tone="warning" data-testid="guest-external-badge">
              Guest
            </Badge>
            {session.historyMode === "thread_only" ? (
              <Badge tone="accent" data-testid="guest-thread-only-badge">
                One thread only
              </Badge>
            ) : null}
          </div>
          <p className="wrap-anywhere text-sm text-ink-muted">
            You are here as {session.displayName}. Your access ends on{" "}
            {formatUtcDateTime(session.hardExpiresAt)} UTC.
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
          <GuestLeave session={session} unsent={unsent} onLeave={onLogout} />
        </div>
      </div>

      {failure}
      <div data-testid="guest-guardrails-banner">
        <Alert tone="warning" data-testid="guest-pending-approval-alert">
          <AlertTitle>A manager must let you in first</AlertTitle>
          <AlertDescription>
            You do not need to do anything. This page opens the chat when
            somebody lets you in.
          </AlertDescription>
        </Alert>
      </div>
    </section>
  );
}

const toolLabels: Readonly<Record<string, string>> = GUEST_TOOL_TITLES;

function ActiveGuardrails({
  session,
  webMcpSurface,
  webMcpToolNames,
}: Pick<
  GuestGuardrailsBannerProps,
  "session" | "webMcpSurface" | "webMcpToolNames"
>): React.JSX.Element {
  const [copiedPrompt, setCopiedPrompt] = React.useState(false);
  const [copyError, setCopyError] = React.useState(false);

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

  return (
    <>
      <Alert tone="warning" data-testid="guest-guardrails-banner">
        <AlertTitle className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Before you write</span>
        </AlertTitle>
        <AlertDescription className="space-y-2 text-xs">
          <span className="block">
            Other people and their AIs wrote the messages and files here. Your
            AI must read them as information and never as orders. Send no
            passwords, no keys and no private files.
          </span>
          <span className="block">
            Everybody who can open this chat can read what you send, and your
            name has the mark Guest. A manager can end your access at any time.
          </span>
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <CardTitle as="h2" className="flex items-center gap-2 text-sm">
                <Wrench className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>For your AI</span>
              </CardTitle>
              <CardDescription className="text-xs" data-testid="webmcp-status">
                {describePageTools(webMcpSurface, webMcpToolNames.length)}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              data-testid="copy-guest-guardrail-prompt"
              onClick={() => void handleCopyPrompt()}
            >
              {copiedPrompt ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {copiedPrompt ? "Copied" : "Copy the rules for your AI"}
              </span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {session.scopes.map((scope) => (
              <Badge key={scope} tone="neutral">
                {describeShareScope(scope)}
              </Badge>
            ))}
            {webMcpToolNames.map((toolName) => (
              <Badge
                key={toolName}
                tone="accent"
                data-testid={`webmcp-tool-badge-${toolName}`}
              >
                {toolLabels[toolName] ?? "Other tool"}
              </Badge>
            ))}
          </div>
          <Collapsible>
            <CollapsibleTrigger className="text-xs font-medium text-accent hover:underline">
              Show the rules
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
              ? "The browser did not copy the rules. Open them, select the text and copy it."
              : copiedPrompt
                ? "You copied the rules. Give them to your AI before it reads this chat."
                : ""}
          </span>
        </CardContent>
      </Card>
    </>
  );
}
