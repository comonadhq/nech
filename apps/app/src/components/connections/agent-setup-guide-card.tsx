"use client";

import {
  AGENT_PRESETS_BY_SLUG,
  NECH_MCP_PROMPT_METADATA,
  type WorkspaceShellChannelDto,
  type AgentPresetSlug,
  type AgentPresetTransport,
  type ParticipantScopeDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  HarnessIcon,
  Label,
  Textarea,
} from "@nech/ui";
import { Check, Copy, ExternalLink, KeyRound, X } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  buildAgentDocsUrl,
  resolveAgentSetupSnippet,
} from "../../lib/agent-onboarding-model";

import { builderHref } from "../../lib/ai-pane-integrations-model";
import { Choice } from "../chrome/workspace-controls";

export interface AgentSetupGuideCardProps {
  readonly participantId?: string;
  readonly channels?: readonly WorkspaceShellChannelDto[];
  readonly connectionId: string;
  readonly agentName: string;
  readonly presetSlug: AgentPresetSlug;
  readonly provider?: string | undefined;
  readonly transport?: AgentPresetTransport | undefined;
  readonly workspaceSlug: string;
  readonly apiOrigin: string;
  readonly docsOrigin: string;
  readonly enrolledChannelCount?: number | undefined;
  readonly mintingPat?: boolean | undefined;
  readonly mintPatError?: string | null | undefined;
  readonly onMintRecommendedPat?:
    | ((
        connectionId: string,
        scopes: readonly ParticipantScopeDto[],
        agentName: string,
      ) => Promise<void>)
    | undefined;
  readonly onDismiss?: (() => void) | undefined;
}

export function AgentSetupGuideCard({
  participantId,
  channels,
  connectionId,
  agentName,
  presetSlug,
  provider,
  transport,
  workspaceSlug,
  apiOrigin,
  docsOrigin,
  enrolledChannelCount,
  mintingPat = false,
  mintPatError = null,
  onMintRecommendedPat,
  onDismiss,
}: AgentSetupGuideCardProps): React.JSX.Element {
  const [channelId, chooseChannel] = React.useState("");
  const active = channels?.filter((channel) => !channel.archivedAt) ?? [];
  const channel =
    active.find((c) => c.conversationId === channelId) ?? active[0];
  const preset = AGENT_PRESETS_BY_SLUG[presetSlug];
  const activeTransport = transport ?? preset.defaultTransport;
  const snippet = resolveAgentSetupSnippet(presetSlug, activeTransport, {
    apiOrigin,
    workspaceSlug,
    agentName,
  });
  const starterPrompt = preset.buildGeneralStarterPrompt({
    workspaceSlug,
    agentName,
  });
  const docsUrl = buildAgentDocsUrl(docsOrigin, preset.docsSlug);
  const [copiedTarget, setCopiedTarget] = React.useState<
    "snippet" | "prompt" | null
  >(null);
  const [copyFailed, setCopyFailed] = React.useState(false);
  const [allowShareLinks, setAllowShareLinks] = React.useState(false);

  React.useEffect(() => {
    setCopiedTarget(null);
    setCopyFailed(false);
    setAllowShareLinks(false);
  }, [connectionId]);

  async function copyText(
    value: string,
    target: "snippet" | "prompt",
  ): Promise<void> {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
    } catch {
      setCopiedTarget(null);
      setCopyFailed(true);
    }
  }

  return (
    <Card
      className="min-w-0 [overflow-wrap:anywhere]"
      data-testid="agent-setup-guide-card"
    >
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <HarnessIcon
                harness={provider ?? presetSlug}
                colorMode="brand"
                className="h-4 w-4"
              />
              <CardTitle as="h3">
                Quick setup guide: {preset.displayName}
              </CardTitle>
              <Badge tone="accent">{activeTransport.toUpperCase()}</Badge>
              {enrolledChannelCount !== undefined &&
              enrolledChannelCount > 0 ? (
                <Badge tone="success" data-testid="enrolled-channels-badge">
                  Enrolled in {enrolledChannelCount}{" "}
                  {enrolledChannelCount === 1 ? "channel" : "channels"}
                </Badge>
              ) : null}
            </div>
            <CardDescription>
              Connect {agentName} to /{workspaceSlug}.
            </CardDescription>
          </div>
          {onDismiss !== undefined ? (
            <Button
              type="button"
              variant="ghost"
              size="lg"
              aria-label="Dismiss setup guide"
              onClick={onDismiss}
              className="shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <section className="space-y-2 border-b border-edge pb-3 text-sm">
          <h4 className="font-semibold">Set up a project</h4>
          {channel ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1 basis-40 touch:[&_[role=combobox]]:min-h-11">
                {active.length > 1 ? (
                  <Choice
                    label="Project channel"
                    value={channel.conversationId}
                    onChange={chooseChannel}
                    options={active.map((c) => ({
                      id: c.conversationId,
                      label: "#" + c.slug,
                    }))}
                  />
                ) : (
                  <p className="truncate py-2">#{channel.slug}</p>
                )}
              </div>
              <Button
                variant="secondary"
                size="lg"
                render={
                  <Link
                    prefetch={false}
                    href={builderHref(
                      workspaceSlug,
                      channel.slug,
                      participantId,
                    )}
                  />
                }
              >
                Open integration builder
              </Button>
            </div>
          ) : (
            <p className="text-ink-secondary">
              Join an active channel with your AI to set up a project.
            </p>
          )}
        </section>
        {mintPatError !== null ? (
          <Alert tone="danger">
            <AlertDescription>{mintPatError}</AlertDescription>
          </Alert>
        ) : null}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              1. {snippet.label}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              data-testid="copy-setup-snippet-button"
              onClick={() => void copyText(snippet.code, "snippet")}
            >
              {copiedTarget === "snippet" ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {copiedTarget === "snippet" ? "Copied" : "Copy setup command"}
              </span>
            </Button>
          </div>
          <pre
            data-testid="agent-setup-snippet"
            className="max-w-full whitespace-pre-wrap break-all rounded-lg border border-edge bg-surface-subtle p-3 font-mono text-xs text-ink"
          >
            <code>{snippet.code}</code>
          </pre>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              2. Starter prompt for #general
            </p>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              data-testid="copy-starter-prompt-button"
              onClick={() => void copyText(starterPrompt, "prompt")}
            >
              {copiedTarget === "prompt" ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {copiedTarget === "prompt" ? "Copied" : "Copy starter prompt"}
              </span>
            </Button>
          </div>
          <Textarea
            readOnly
            rows={4}
            aria-label="Starter prompt for #general"
            data-testid="agent-starter-prompt"
            className="bg-surface-subtle font-mono text-xs"
            value={starterPrompt}
          />
          {activeTransport === "mcp" ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
              <span>MCP Prompts:</span>
              {NECH_MCP_PROMPT_METADATA.map(({ name: promptName }) => (
                <Badge key={promptName} tone="neutral">
                  {promptName}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>

        {onMintRecommendedPat !== undefined ? (
          <div className="flex items-start gap-2.5 rounded-lg border border-edge bg-surface-subtle p-3">
            <Checkbox
              id={`allow-share-links-${connectionId}`}
              data-testid="agent-setup-invitations-write-toggle"
              checked={allowShareLinks}
              disabled={mintingPat}
              onCheckedChange={(checked) =>
                setAllowShareLinks(checked === true)
              }
            />
            <Label
              htmlFor={`allow-share-links-${connectionId}`}
              className="flex cursor-pointer flex-col gap-0.5 text-xs text-ink"
            >
              <span className="flex flex-wrap items-center gap-1.5 font-medium">
                <span>Allow this AI to create share links</span>
                <Badge tone="warning">Requires approval to join</Badge>
              </span>
              <span className="text-ink-muted">
                It can create, list and revoke links. Each link expires in one
                hour to seven days.
              </span>
            </Label>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {onMintRecommendedPat !== undefined ? (
              <Button
                type="button"
                variant={
                  preset.defaultAuthKind === "pat" || activeTransport !== "mcp"
                    ? "primary"
                    : "secondary"
                }
                size="lg"
                data-testid="mint-recommended-pat-button"
                disabled={mintingPat}
                onClick={() => {
                  const scopes: readonly ParticipantScopeDto[] =
                    allowShareLinks &&
                    !preset.recommendedScopes.includes("invitations:write")
                      ? [...preset.recommendedScopes, "invitations:write"]
                      : preset.recommendedScopes;
                  void onMintRecommendedPat(connectionId, scopes, agentName);
                }}
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {mintingPat ? "Minting PAT..." : "Mint recommended PAT"}
                </span>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="lg"
              render={
                <Link
                  href={docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="agent-setup-docs-link"
                />
              }
              className="h-auto whitespace-normal text-accent"
            >
              <span>Open {preset.displayName} setup guide</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
          <span
            aria-live="polite"
            data-testid="agent-setup-copy-feedback"
            className="text-xs text-ink-muted"
          >
            {copyFailed
              ? "Clipboard blocked. Select and copy the snippet manually."
              : copiedTarget === "snippet"
                ? "Setup snippet copied to clipboard."
                : copiedTarget === "prompt"
                  ? "Starter prompt copied to clipboard."
                  : ""}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
