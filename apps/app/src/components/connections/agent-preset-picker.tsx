"use client";

import {
  AGENT_PRESETS,
  AGENT_PRESETS_BY_SLUG,
  type AgentPresetAuthKind,
  type AgentPresetSlug,
} from "@nech/contracts";
import { Badge, Button, HarnessIcon } from "@nech/ui";
import { ExternalLink } from "lucide-react";
import type * as React from "react";
import { buildAgentDocsUrl } from "../../lib/agent-onboarding-model";

export interface AgentPresetPickerProps {
  readonly selectedSlug: AgentPresetSlug;
  readonly onSelect: (slug: AgentPresetSlug) => void;
  readonly docsOrigin: string;
  readonly disabled?: boolean | undefined;
}

const AUTH_LABELS: Readonly<Record<AgentPresetAuthKind, string>> = {
  oauth: "OAuth",
  pat: "PAT",
  signing_secret: "Signed",
};

export function AgentPresetPicker({
  selectedSlug,
  onSelect,
  docsOrigin,
  disabled = false,
}: AgentPresetPickerProps): React.JSX.Element {
  const activePreset = AGENT_PRESETS_BY_SLUG[selectedSlug];
  const docsUrl = buildAgentDocsUrl(docsOrigin, activePreset.slug);

  return (
    <div className="space-y-3" data-testid="agent-preset-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Choose an agent client ({AGENT_PRESETS.length} presets)
        </p>
        <a
          href={docsUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="agent-preset-docs-link"
          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
        >
          <span>{activePreset.displayName} docs</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {AGENT_PRESETS.map((preset) => {
          const isSelected = preset.slug === selectedSlug;
          return (
            <Button
              key={preset.slug}
              type="button"
              variant={isSelected ? "primary" : "secondary"}
              size="sm"
              aria-pressed={isSelected}
              data-testid={`agent-preset-${preset.slug}`}
              disabled={disabled}
              onClick={() => onSelect(preset.slug)}
              className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left whitespace-normal"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold leading-tight">
                <HarnessIcon
                  harness={preset.slug}
                  colorMode={isSelected ? "monochrome" : "brand"}
                  className="h-3.5 w-3.5"
                />
                <span>{preset.displayName}</span>
              </span>
              <span className="flex flex-wrap items-center gap-1">
                <Badge tone={isSelected ? "accent" : "neutral"}>
                  {preset.defaultTransport.toUpperCase()}
                </Badge>
                <Badge tone="neutral">
                  {AUTH_LABELS[preset.defaultAuthKind]}
                </Badge>
              </span>
            </Button>
          );
        })}
      </div>

      <div className="rounded-lg border border-edge bg-surface-subtle px-3 py-2.5 text-xs text-ink-secondary">
        <p className="font-medium text-ink">{activePreset.summary}</p>
        <p className="mt-1 text-ink-muted">
          Supported transports: {activePreset.supportedTransports.join(", ")}.
          Default auth: {AUTH_LABELS[activePreset.defaultAuthKind]}.
        </p>
      </div>
    </div>
  );
}
