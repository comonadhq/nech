"use client";

import {
  DEFAULT_INTEGRATION_CONFIG,
  type ConnectionSummaryDto,
  type ParticipantProfileDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import {
  Checkbox,
  Label,
  CompactButton,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  HarnessIcon,
  buttonVariants,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { useReducer, useState } from "react";
import {
  botInstructions,
  profileClient,
} from "../../lib/ai-pane-integrations-model";
import {
  defaultAction,
  editProjects,
  integrationConnection,
  integrationOutputs,
  integrationSummary,
  type PromptAction,
} from "../../lib/integration-builder-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { Choice, TextField } from "../chrome/workspace-controls";
import {
  Outputs,
  PromptChoice,
} from "../conversations/integration-builder-outputs";
import { ProjectRows } from "../conversations/integration-builder-projects";
import {
  MissingPermissions,
  Participation,
  Segments,
} from "../conversations/integration-builder-switchboard";
import { useConnectionScopes } from "../conversations/use-connection-scopes";

import { PartFailed } from "./profile-parts";
import { readRemainingProjects } from "./read-ai-chats";

interface UpdateProps {
  readonly view: Pick<WorkspaceShellView, "workspace" | "viewer">;
  readonly profile: Pick<
    ParticipantProfileDto,
    "participantId" | "displayName" | "primaryProvider"
  >;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly connections: readonly ConnectionSummaryDto[];
}

interface DialogProps extends UpdateProps {
  readonly cursor: string | null;
  readonly view: WorkspaceShellView;
}

function SharedProjects(props: DialogProps) {
  const { view, profile, cursor, channels } = props;
  const remaining = useQuery({
    queryKey: [
      "oversight",
      view.workspace.id,
      "more-projects",
      profile.participantId,
      cursor,
    ],
    enabled: !!cursor,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      cursor
        ? readRemainingProjects(
            view.workspace.slug,
            profile.participantId,
            signal,
            cursor,
          )
        : Promise.resolve([]),
  });
  if (cursor && remaining.isError)
    return (
      <PartFailed
        text="Nech could not read the rest of the channels."
        onRetry={() => void remaining.refetch()}
      />
    );
  if (cursor && !remaining.data) return <p>Reading channels…</p>;
  const ids = new Set(remaining.data);
  for (const channel of channels) ids.delete(channel.conversationId);
  const projects = [
    ...channels,
    ...view.channels.filter((c) => !c.archivedAt && ids.has(c.conversationId)),
  ];
  return projects.length ? (
    <UpdateInstructions {...props} channels={projects} />
  ) : (
    <p>You and this AI share no active channels.</p>
  );
}

export function AiUpdateInstructionsDialog(props: DialogProps) {
  return (
    <Dialog>
      <DialogTrigger
        render={
          <CompactButton className="mt-3" size="form" variant="secondary" />
        }
      >
        Update instructions
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="max-w-2xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <DialogTitle>Update instructions</DialogTitle>
          <DialogClose
            className={buttonVariants({ variant: "ghost", size: "lg" })}
          >
            Close
          </DialogClose>
        </div>
        <SharedProjects {...props} key={props.profile.participantId} />
      </DialogContent>
    </Dialog>
  );
}

export function UpdateInstructions({
  view,
  profile,
  channels,
  connections,
}: UpdateProps) {
  const { id: workspaceId, slug: workspaceSlug } = view.workspace;
  const client = profileClient(profile);
  const connection = view.viewer.canManageWorkspace
    ? integrationConnection(connections, client)
    : undefined;
  const scopes = useConnectionScopes(
    workspaceSlug,
    workspaceId,
    connection?.connectionId,
  );
  const [config, change] = useState(DEFAULT_INTEGRATION_CONFIG);
  const [action, setAction] = useState<PromptAction>(() =>
    defaultAction(client.preset) === "bot" ? "bot" : "upgrade",
  );
  const [multi, setMulti] = useState(false);
  const [selected, select] = useState(channels[0]?.conversationId);
  const [repository, setRepository] = useState("");
  const [included, setIncluded] = useState(() =>
    channels.map((c) => c.conversationId),
  );
  const [rows, edit] = useReducer(
    editProjects,
    channels.map(({ conversationId }, id) => ({
      id,
      conversationId,
      repository: "",
    })),
  );
  const channel = multi
    ? channels[0]
    : channels.find((c) => c.conversationId === selected);
  const bot = action === "bot";
  const output = bot
    ? {
        ...integrationSummary(config, client.name, scopes),
        ...botInstructions(
          client.name,
          config,
          channels.filter((c) => included.includes(c.conversationId)),
        ),
        file: null,
        error: null,
      }
    : channel
      ? integrationOutputs({
          workspaceId,
          workspaceSlug,
          client,
          config,
          scopes,
          channel,
          channels,
          action,
          target: client.preset.instructionTargets[0],
          fileStyle: "live",
          repository,
          rows: multi ? rows : null,
        })
      : null;
  return (
    <div className="@container min-w-0 space-y-4 text-sm touch:[&_input]:min-h-11 touch:[&_[role=combobox]]:min-h-11 touch:[&_[role=tab]]:min-h-11 [overflow-wrap:anywhere]">
      <div className="flex min-w-0 items-center gap-2">
        <HarnessIcon harness={client.provider} className="size-5 shrink-0" />
        <span className="min-w-0 truncate font-medium" title={client.name}>
          {client.name}
        </span>
      </div>
      <PromptChoice action={action} change={setAction} />
      <div className="grid gap-4 @xl:grid-cols-2">
        <div className="min-w-0 space-y-3">
          {bot ? (
            <fieldset className="min-w-0">
              <legend className="font-medium">Channels</legend>
              <div className="max-h-48 overflow-y-auto">
                {channels.map(({ conversationId: id, slug }) => (
                  <Label
                    key={id}
                    className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1 font-normal leading-5 hover:bg-row-hover touch:min-h-11"
                  >
                    <Checkbox
                      aria-label={"#" + slug}
                      checked={included.includes(id)}
                      onCheckedChange={(checked) =>
                        setIncluded((ids) =>
                          checked
                            ? [...ids, id]
                            : ids.filter((item) => item !== id),
                        )
                      }
                    />
                    <span className="min-w-0 truncate">#{slug}</span>
                  </Label>
                ))}
              </div>
            </fieldset>
          ) : (
            <>
              <Segments<"single" | "multi">
                label="Projects"
                value={multi ? "multi" : "single"}
                options={[
                  { value: "single", label: "One project" },
                  { value: "multi", label: "Several projects" },
                ]}
                change={(value) => {
                  const selectedRow = rows.find(
                    (row) => row.conversationId === selected,
                  );
                  if (
                    value === "multi" &&
                    selectedRow &&
                    !selectedRow.repository &&
                    repository
                  )
                    edit({
                      kind: "update",
                      id: selectedRow.id,
                      change: { repository },
                    });
                  setMulti(value === "multi");
                }}
              />
              {multi ? (
                <p className="text-ink-secondary">
                  Enter the repository for each project you want to include.
                  Remove any others.
                </p>
              ) : (
                <>
                  <div>
                    <Choice
                      label="Project channel"
                      value={channel?.conversationId ?? ""}
                      options={channels.map((c) => ({
                        id: c.conversationId,
                        label: "#" + c.slug,
                      }))}
                      onChange={(id) => {
                        select(id);
                        setRepository("");
                      }}
                    />
                  </div>
                  <TextField
                    label="Repository (optional)"
                    value={repository}
                    onChange={setRepository}
                  />
                </>
              )}
            </>
          )}
        </div>
        <Participation config={config} change={change} />
      </div>
      {!bot && multi ? (
        <ProjectRows channels={channels} rows={rows} edit={edit} />
      ) : null}
      {output ? (
        <>
          <p className="text-ink-secondary">{output.summary}</p>
          <MissingPermissions missing={output.missing} />
          {output.error ? <p className="text-warning">{output.error}</p> : null}
          <Outputs
            multi={multi && !bot}
            action={action}
            promptOnly={bot}
            {...output}
          />
        </>
      ) : (
        <p>Choose an active channel.</p>
      )}
    </div>
  );
}
