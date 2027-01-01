"use client";

import {
  AGENT_HARNESS_CATALOG,
  type AgentPresetSlug,
  type AgentPresetTransport,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldDescription,
  FieldLabel,
  HarnessIcon,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import { Plus } from "lucide-react";
import * as React from "react";
import type { EnrollableChannelPlan } from "../../lib/agent-onboarding-model";
import { AgentIdentityPreview } from "../agents/agent-identity-preview";
import { useWrittenBefore } from "../use-written-before";
import { AgentChannelPicker } from "./agent-channel-picker";
import { AgentPresetPicker } from "./agent-preset-picker";

export interface CreateConnectionCardProps {
  readonly displayName: string;
  readonly setDisplayName: (value: string) => void;
  readonly kind: "agent" | "service";
  readonly setKind: (value: "agent" | "service") => void;
  readonly participantKindLocked?: boolean | undefined;
  readonly transport: AgentPresetTransport;
  readonly setTransport: (value: AgentPresetTransport) => void;
  readonly provider: string;
  readonly setProvider: (value: string) => void;
  readonly presetSlug?: AgentPresetSlug | undefined;
  readonly onSelectPreset?: ((slug: AgentPresetSlug) => void) | undefined;
  readonly docsOrigin?: string | undefined;
  readonly enrollablePlan?: EnrollableChannelPlan | undefined;
  readonly joinGeneral?: boolean | undefined;
  readonly setJoinGeneral?: ((checked: boolean) => void) | undefined;
  readonly selectedChannelIds?: readonly string[] | undefined;
  readonly onToggleChannel?:
    ((conversationId: string, checked: boolean) => void) | undefined;
  readonly destinationUrl: string;
  readonly setDestinationUrl: (value: string) => void;
  readonly creating: boolean;
  readonly error: string | null;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
  readonly description?: string | undefined;
}

export function CreateConnectionCard(
  props: CreateConnectionCardProps,
): React.JSX.Element {
  const displayNameId = "conn-display-name";
  const destinationUrlId = "conn-destination-url";
  const participantKindLocked = props.participantKindLocked === true;
  const effectiveKind = participantKindLocked ? "agent" : props.kind;
  const displayNameRef = React.useRef<HTMLInputElement>(null);
  const destinationUrlRef = React.useRef<HTMLInputElement>(null);
  useWrittenBefore(displayNameRef, props.displayName, props.setDisplayName);
  useWrittenBefore(
    destinationUrlRef,
    props.destinationUrl,
    props.setDestinationUrl,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Create connection</CardTitle>
        <CardDescription>
          {props.description ??
            (participantKindLocked
              ? "Pick an agent client, enroll it in #general, and connect over MCP, REST, webhooks, or A2A."
              : "Pick an agent client or register a workspace service across MCP, webhooks, REST, or A2A.")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          method="post"
          onSubmit={(e) => void props.onSubmit(e)}
          className="space-y-4"
        >
          {props.error !== null ? (
            <Alert tone="danger" data-testid="create-connection-error">
              <AlertTitle>Could not create connection</AlertTitle>
              <AlertDescription>{props.error}</AlertDescription>
            </Alert>
          ) : null}

          {props.presetSlug !== undefined &&
          props.onSelectPreset !== undefined &&
          props.docsOrigin !== undefined ? (
            <AgentPresetPicker
              selectedSlug={props.presetSlug}
              onSelect={props.onSelectPreset}
              docsOrigin={props.docsOrigin}
              disabled={props.creating}
            />
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field name={displayNameId}>
              <FieldLabel htmlFor={displayNameId}>Display name</FieldLabel>
              <Input
                ref={displayNameRef}
                id={displayNameId}
                value={props.displayName}
                maxLength={120}
                placeholder="Claude Release Assistant"
                onChange={(e) => props.setDisplayName(e.target.value)}
                disabled={props.creating}
              />
            </Field>

            <div>
              <Select
                value={effectiveKind}
                onValueChange={(value) => {
                  if (
                    value === "agent" ||
                    (!participantKindLocked && value === "service")
                  ) {
                    props.setKind(value);
                  }
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Participant kind
                </SelectLabel>
                <SelectTrigger
                  disabled={props.creating || participantKindLocked}
                >
                  <SelectValue placeholder="Kind" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="agent">Agent</SelectItem>
                    {!participantKindLocked ? (
                      <SelectItem value="service">Service</SelectItem>
                    ) : null}
                  </SelectList>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Select
                value={props.transport}
                onValueChange={(value) => {
                  if (
                    value === "webhook" ||
                    value === "mcp" ||
                    value === "rest" ||
                    value === "a2a"
                  ) {
                    props.setTransport(value);
                  }
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Transport
                </SelectLabel>
                <SelectTrigger disabled={props.creating}>
                  <SelectValue placeholder="Transport" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="mcp">mcp</SelectItem>
                    <SelectItem value="rest">rest</SelectItem>
                    <SelectItem value="webhook">webhook</SelectItem>
                    <SelectItem value="a2a">a2a</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Select
                value={props.provider}
                onValueChange={(value) => {
                  if (typeof value === "string") props.setProvider(value);
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Provider
                </SelectLabel>
                <SelectTrigger disabled={props.creating}>
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <HarnessIcon
                      harness={props.provider}
                      colorMode="brand"
                      className="h-3.5 w-3.5"
                    />
                    <SelectValue placeholder="Provider" />
                  </span>
                </SelectTrigger>
                <SelectContent className="max-h-72 overflow-y-auto">
                  <SelectList>
                    {AGENT_HARNESS_CATALOG.map((entry) => (
                      <SelectItem
                        key={entry.slug}
                        value={entry.slug}
                        label={entry.displayName}
                        leading={
                          <HarnessIcon
                            iconId={entry.iconId}
                            colorMode="brand"
                            className="h-3.5 w-3.5"
                          />
                        }
                      >
                        {entry.displayName}
                      </SelectItem>
                    ))}
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
          </div>

          <AgentIdentityPreview
            name={props.displayName}
            provider={props.provider}
            kind={effectiveKind}
          />
          {effectiveKind === "agent" &&
          props.enrollablePlan !== undefined &&
          props.joinGeneral !== undefined &&
          props.setJoinGeneral !== undefined &&
          props.selectedChannelIds !== undefined &&
          props.onToggleChannel !== undefined ? (
            <AgentChannelPicker
              plan={props.enrollablePlan}
              joinGeneral={props.joinGeneral}
              onJoinGeneralChange={props.setJoinGeneral}
              selectedChannelIds={props.selectedChannelIds}
              onToggleChannel={props.onToggleChannel}
              disabled={props.creating}
            />
          ) : null}

          <Field name={destinationUrlId}>
            <FieldLabel htmlFor={destinationUrlId}>
              Outbound destination URL (optional, HTTPS required)
            </FieldLabel>
            <Input
              ref={destinationUrlRef}
              id={destinationUrlId}
              value={props.destinationUrl}
              placeholder="https://hooks.example.com/nech"
              onChange={(e) => props.setDestinationUrl(e.target.value)}
              disabled={props.creating}
            />
            <FieldDescription>
              Private, loopback, and metadata addresses are rejected by the
              egress policy.
            </FieldDescription>
          </Field>

          <Button type="submit" variant="primary" disabled={props.creating}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{props.creating ? "Creating..." : "Create connection"}</span>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
