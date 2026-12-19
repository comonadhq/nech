"use client";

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
import type * as React from "react";

export interface CreateConnectionCardProps {
  readonly displayName: string;
  readonly setDisplayName: (value: string) => void;
  readonly kind: "agent" | "service";
  readonly setKind: (value: "agent" | "service") => void;
  readonly transport: "webhook" | "mcp" | "rest" | "a2a";
  readonly setTransport: (value: "webhook" | "mcp" | "rest" | "a2a") => void;
  readonly provider: string;
  readonly setProvider: (value: string) => void;
  readonly destinationUrl: string;
  readonly setDestinationUrl: (value: string) => void;
  readonly creating: boolean;
  readonly error: string | null;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}

export function CreateConnectionCard(
  props: CreateConnectionCardProps,
): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Create connection</CardTitle>
        <CardDescription>
          Register a new agent or service participant connection for MCP,
          webhooks, REST, or A2A.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void props.onSubmit(e)} className="space-y-4">
          {props.error !== null ? (
            <Alert tone="danger" data-testid="create-connection-error">
              <AlertTitle>Could not create connection</AlertTitle>
              <AlertDescription>{props.error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field name="conn-display-name">
              <FieldLabel htmlFor="conn-display-name">Display name</FieldLabel>
              <Input
                id="conn-display-name"
                value={props.displayName}
                maxLength={120}
                placeholder="Webhook Bot"
                onChange={(e) => props.setDisplayName(e.target.value)}
                disabled={props.creating}
              />
            </Field>

            <div>
              <Select
                value={props.kind}
                onValueChange={(value) => {
                  if (value === "agent" || value === "service") {
                    props.setKind(value);
                  }
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Participant kind
                </SelectLabel>
                <SelectTrigger disabled={props.creating}>
                  <SelectValue placeholder="Kind" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="agent">Agent</SelectItem>
                    <SelectItem value="service">Service</SelectItem>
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
                    <SelectItem value="webhook">webhook</SelectItem>
                    <SelectItem value="mcp">mcp</SelectItem>
                    <SelectItem value="rest">rest</SelectItem>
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
                  <SelectValue placeholder="Provider" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="custom">custom</SelectItem>
                    <SelectItem value="chatgpt">chatgpt</SelectItem>
                    <SelectItem value="grok">grok</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
          </div>

          <Field name="conn-destination-url">
            <FieldLabel htmlFor="conn-destination-url">
              Outbound destination URL (optional, HTTPS required)
            </FieldLabel>
            <Input
              id="conn-destination-url"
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
