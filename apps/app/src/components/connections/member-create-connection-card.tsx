"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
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

export interface MemberCreateConnectionCardProps {
  readonly displayName: string;
  readonly setDisplayName: (value: string) => void;
  readonly provider: string;
  readonly setProvider: (value: string) => void;
  readonly creating: boolean;
  readonly formError: string | null;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}

export function MemberCreateConnectionCard({
  displayName,
  setDisplayName,
  provider,
  setProvider,
  creating,
  formError,
  onSubmit,
}: MemberCreateConnectionCardProps): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Create MCP agent connection</CardTitle>
        <CardDescription>
          Register a personal MCP agent so you can bind it during OAuth sign-in
          and inspect its conversations.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={onSubmit}
          className="grid gap-4 sm:grid-cols-[1fr_180px_auto] sm:items-end"
        >
          <Field name="member-agent-name">
            <FieldLabel htmlFor="member-agent-name">
              Agent display name
            </FieldLabel>
            <Input
              id="member-agent-name"
              value={displayName}
              maxLength={120}
              disabled={creating}
              placeholder="My Research Agent"
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </Field>
          <Select
            value={provider}
            onValueChange={(value) => {
              if (typeof value === "string") setProvider(value);
            }}
          >
            <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
              Provider
            </SelectLabel>
            <SelectTrigger disabled={creating}>
              <SelectValue placeholder="Provider" />
            </SelectTrigger>
            <SelectContent>
              <SelectList>
                <SelectItem value="chatgpt">chatgpt</SelectItem>
                <SelectItem value="grok">grok</SelectItem>
                <SelectItem value="custom">custom</SelectItem>
              </SelectList>
            </SelectContent>
          </Select>
          <Button type="submit" variant="primary" disabled={creating}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{creating ? "Creating..." : "Create agent connection"}</span>
          </Button>
        </form>
        {formError !== null ? (
          <div className="mt-3">
            <Alert tone="danger">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
