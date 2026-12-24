"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  FieldLabel,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@nech/ui";
import { Plus } from "lucide-react";
import * as React from "react";
import type { M4ConversationOption } from "../../lib/m4-page-context";
import { Check, MultiChoice } from "../workspace-chrome";
import type { CreateRequestSubmission } from "./use-requests-data";

interface CreateRequestCardProps {
  readonly lockedId?: string | undefined;
  readonly channels: readonly M4ConversationOption[];
  readonly activeConversations: readonly M4ConversationOption[];
  readonly eligibleAssignees: readonly WorkspaceShellParticipantDto[];
  readonly creating: boolean;
  readonly createError: string | null;
  readonly onClearError: (message: string | null) => void;
  readonly onCreate: (input: CreateRequestSubmission) => Promise<unknown>;
}

export function CreateRequestCard({
  lockedId,
  channels,
  activeConversations,
  eligibleAssignees,
  creating,
  createError,
  onClearError,
  onCreate,
}: CreateRequestCardProps): React.JSX.Element {
  const [pool, setPool] = React.useState(false);
  const [requiredCapabilities, setCapabilities] = React.useState<
    readonly string[]
  >([]);
  const [conversationId, setConversationId] = React.useState<string>(
    lockedId ?? activeConversations[0]?.id ?? "",
  );
  const [assigneeId, setAssigneeId] = React.useState<string>(
    eligibleAssignees[0]?.participantId ?? "",
  );
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [requiresReview, setRequiresReview] = React.useState(true);

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (creating) return;
    if (conversationId === "" || (!pool && assigneeId === "")) {
      onClearError("Select both a conversation and an assignee.");
      return;
    }
    if (title.trim() === "" || body.trim() === "") {
      onClearError("Title and request details are required.");
      return;
    }
    const created = await onCreate({
      conversationId,
      pool,
      assigneeId,
      requiredCapabilities,
      title,
      body,
      requiresReview,
    });
    if (created !== null) {
      setTitle("");
      setBody("");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create request</CardTitle>
        <CardDescription>
          Assign a tracked request inside any active conversation you belong to.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {createError !== null ? (
          <div className="mb-4">
            <Alert tone="danger">
              <AlertDescription>{createError}</AlertDescription>
            </Alert>
          </div>
        ) : null}
        <form
          method="post"
          onSubmit={(e) => void handleSubmit(e)}
          className="grid gap-4 md:grid-cols-2"
        >
          <div>
            {channels.length ? (
              <Check
                label="Open pool (claimable)"
                checked={pool}
                onChange={(on) => {
                  setPool(on);
                  if (on && !channels.some((c) => c.id === conversationId)) {
                    setConversationId(channels[0]?.id ?? "");
                  }
                }}
              />
            ) : null}
            <Select
              value={conversationId}
              onValueChange={(value) => {
                if (typeof value === "string") setConversationId(value);
              }}
            >
              <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                Conversation
              </SelectLabel>
              <SelectTrigger disabled={creating || !!lockedId}>
                <SelectValue placeholder="Select conversation" />
              </SelectTrigger>
              <SelectContent>
                <SelectList>
                  {(pool ? channels : activeConversations).map((conv) => (
                    <SelectItem key={conv.id} value={conv.id}>
                      {conv.label}
                    </SelectItem>
                  ))}
                </SelectList>
              </SelectContent>
            </Select>
          </div>

          <div>
            {pool ? (
              <MultiChoice
                label="Required capabilities"
                limit={16}
                values={requiredCapabilities}
                onChange={setCapabilities}
              />
            ) : (
              <Select
                value={assigneeId}
                onValueChange={(value) => {
                  if (typeof value === "string") setAssigneeId(value);
                }}
              >
                <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                  Assignee
                </SelectLabel>
                <SelectTrigger disabled={creating}>
                  <SelectValue placeholder="Select assignee" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    {eligibleAssignees.map((member) => (
                      <SelectItem
                        key={member.participantId}
                        value={member.participantId}
                      >
                        {member.displayName} ({member.kind})
                      </SelectItem>
                    ))}
                  </SelectList>
                </SelectContent>
              </Select>
            )}
          </div>

          <Field className="md:col-span-2">
            <FieldLabel htmlFor="request-title-input">Title</FieldLabel>
            <Input
              id="request-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Review release readiness checklist"
              maxLength={200}
              disabled={creating}
            />
          </Field>

          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="request-body-input">Request details</Label>
            <Textarea
              id="request-body-input"
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Describe the expected deliverable and acceptance checks..."
              disabled={creating}
            />
          </div>

          <div className="flex items-center gap-2 md:col-span-2">
            <Checkbox
              id="request-requires-review"
              checked={requiresReview}
              onCheckedChange={(checked) => setRequiresReview(checked === true)}
              disabled={creating}
            />
            <Label htmlFor="request-requires-review">
              Require requester review before completion
            </Label>
          </div>

          <div className="md:col-span-2">
            <Button type="submit" variant="primary" disabled={creating}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{creating ? "Creating..." : "Create request"}</span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
