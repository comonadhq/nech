"use client";

import {
  buildChannelIntegrationRules,
  buildProjectWatcherCommand,
  type GetChannelInstructionsResponseDto,
  type IntegrationFileStyle,
  type ProjectTarget,
  type WorkspaceShellChannelDto,
  type WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { Alert, Button } from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { useReducer, useState } from "react";
import {
  defaultAction,
  editProjects,
  integrationClients,
  integrationConnection,
  integrationOutputs,
  integrationRules,
  knownScopes,
  type ChannelMembers,
  type IntegrationClient,
  type PromptAction,
} from "../../lib/integration-builder-model";
import type { ItemMemory } from "../../lib/item-memory";
import { peopleDirectoryQuery } from "../agents/use-people-directory";
import { Choice, TextField } from "../chrome/workspace-controls";
import {
  fetchAdminConnections,
  fetchConnectionCredentials,
} from "../connections/connections-api";
import {
  ChannelInstructionsPanel,
  type DraftEditor,
  type InstructionsDraft,
} from "./channel-instructions-panel";
import { ProjectRows } from "./integration-builder-projects";
import { Advanced, Outputs } from "./integration-builder-outputs";
import {
  Participation,
  Segments,
  Switchboard,
} from "./integration-builder-switchboard";

interface Context {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly channel: WorkspaceShellChannelDto;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly members: ChannelMembers;
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly viewerParticipantId: string;
  readonly canPublish: boolean;
  readonly instructions: GetChannelInstructionsResponseDto;
}

export function ProjectAgentConnectPanel(
  props: Context & {
    apiOrigin?: string | undefined;
    isArchived: boolean;
    memory?: ItemMemory<InstructionsDraft | null> | undefined;
    onPublished: () => Promise<void>;
  },
) {
  const {
    workspaceSlug,
    channel,
    instructions,
    canPublish,
    isArchived,
    memory,
    onPublished,
    apiOrigin,
  } = props;
  return (
    <ChannelInstructionsPanel
      workspaceSlug={workspaceSlug}
      conversationId={channel.conversationId}
      instructions={instructions}
      canPublish={canPublish}
      isArchived={isArchived}
      memory={memory}
      onPublished={onPublished}
      builder={(editor) =>
        !isArchived && apiOrigin ? (
          <ChannelIntegrationBuilder
            {...props}
            apiOrigin={apiOrigin}
            editor={editor}
          />
        ) : null
      }
    />
  );
}

function useGrantedScopes(
  { workspaceSlug, workspaceId, canPublish }: Context,
  client: IntegrationClient,
) {
  const enabled = canPublish && client.membership !== "preset";
  const connections = useQuery({
    queryKey: ["admin-connections", workspaceId, "project"],
    queryFn: ({ signal }) => fetchAdminConnections(workspaceSlug, signal),
    enabled,
    retry: false,
  });
  const connection =
    enabled && !connections.isError
      ? integrationConnection(connections.data ?? [], client)
      : undefined;
  const credentials = useQuery({
    queryKey: [
      "admin-connection-credentials",
      workspaceId,
      connection?.connectionId,
    ],
    enabled: !!connection,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      connection
        ? fetchConnectionCredentials(
            workspaceSlug,
            connection.connectionId,
            signal,
          )
        : Promise.resolve([]),
  });
  if (!connection || !credentials.data || credentials.isError) return undefined;
  return knownScopes(credentials.data, credentials.dataUpdatedAt);
}

function ChannelIntegrationBuilder(
  props: Context & { apiOrigin: string; editor: DraftEditor },
) {
  const {
    workspaceSlug,
    workspaceId,
    members,
    participants,
    viewerParticipantId,
  } = props;
  const directory = useQuery({
    ...peopleDirectoryQuery(workspaceSlug, workspaceId),
    enabled: participants.some((p) => p.kind === "agent" && !p.directory),
  });
  const clients = integrationClients(
    members,
    participants,
    viewerParticipantId,
    directory.isError ? undefined : directory.data,
  );
  const [selection, setSelection] = useState(
    () => clients.find((c) => c.membership !== "preset")?.id ?? "claude-code",
  );
  const client =
    clients.find((c) => c.id === selection) ??
    clients.find((c) => c.id === "claude-code");
  if (!client) return null;
  return (
    <BuilderControls
      {...props}
      client={client}
      options={clients}
      select={setSelection}
    />
  );
}

function BuilderControls(
  props: Context & {
    apiOrigin: string;
    editor: DraftEditor;
    client: IntegrationClient;
    options: readonly IntegrationClient[];
    select: (id: string) => void;
  },
) {
  const {
    workspaceSlug,
    workspaceId,
    channel,
    channels,
    canPublish,
    instructions,
    editor,
    apiOrigin,
    client,
    options,
    select,
  } = props;
  const scopes = useGrantedScopes(props, client);
  const live = integrationRules(instructions.latest);
  const [preferences, setPreferences] = useState<typeof live.config | null>(
    null,
  );
  const config = preferences ?? live.config;
  const [target, setTarget] = useState<ProjectTarget | null>(null);
  const [action, setAction] = useState<PromptAction | null>(null);
  const [fileStyle, setStyle] = useState<IntegrationFileStyle>("live");
  const [repository, setRepository] = useState("");
  const [multi, setMulti] = useState(false);
  const [rows, edit] = useReducer(editProjects, [
    { id: 1, conversationId: channel.conversationId, repository: "" },
  ]);
  const fileTarget = target ?? client.preset.instructionTargets[0];
  const promptAction = action ?? defaultAction(client.preset);
  const output = integrationOutputs({
    workspaceSlug,
    workspaceId,
    channel,
    channels,
    client,
    scopes,
    config,
    repository,
    target: fileTarget,
    fileStyle,
    rows: multi ? rows : null,
    action: promptAction,
  });
  const watcher = buildProjectWatcherCommand({
    apiOrigin,
    workspaceId,
    conversationId: channel.conversationId,
  });
  const canLoad =
    canPublish &&
    editor.body !== output.rules &&
    (live.kind !== "managed" ||
      editor.hasDraft ||
      buildChannelIntegrationRules(live.config) !== output.rules);
  return (
    <section
      aria-label="Channel integration builder"
      className="@container min-w-0 space-y-4 rounded-xl border border-edge bg-surface p-4 text-sm text-ink"
    >
      <h2 className="text-base font-semibold">Channel integration builder</h2>
      <Switchboard
        client={client}
        config={config}
        channelSlug={channel.slug}
        count={multi ? rows.length : null}
        status={live.badge}
        summary={output.summary}
      />
      <div className="grid gap-4 @2xl:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <div>
            <Choice
              label="AI or client"
              value={client.id}
              options={options}
              onChange={(id) => {
                select(id);
                setTarget(null);
                setAction(null);
              }}
            />
          </div>
          <Segments<"single" | "multi">
            label="Projects"
            value={multi ? "multi" : "single"}
            options={[
              { value: "single", label: "This project" },
              { value: "multi", label: "Several projects" },
            ]}
            change={(v) => {
              if (
                v === "multi" &&
                rows.length === 1 &&
                rows[0]?.conversationId === channel.conversationId &&
                !rows[0].repository &&
                repository
              )
                edit({
                  kind: "update",
                  id: rows[0].id,
                  change: { repository },
                });
              setMulti(v === "multi");
            }}
          />
          {!multi ? (
            <TextField
              label="Repository (optional)"
              value={repository}
              onChange={setRepository}
            />
          ) : null}
        </div>
        <Participation config={config} change={setPreferences} />
      </div>
      {multi ? (
        <ProjectRows rows={rows} channels={channels} edit={edit} />
      ) : null}
      {output.error ? (
        <p className="text-sm text-warning">{output.error}</p>
      ) : null}
      {output.missing.length ? (
        <Alert tone="warning">
          This connection needs permission to{" "}
          {new Intl.ListFormat("en-GB").format(output.missing)}.
        </Alert>
      ) : null}
      <Advanced
        preset={client.preset}
        target={fileTarget}
        setTarget={setTarget}
        style={fileStyle}
        setStyle={setStyle}
        multi={multi}
        watcher={watcher}
        channel={channel.slug}
      />
      <Outputs
        multi={multi}
        action={promptAction}
        change={setAction}
        {...output}
      />
      {!canPublish ? (
        <p className="text-ink-secondary">
          Only a workspace owner or admin can publish channel instructions.
        </p>
      ) : null}
      {canLoad ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-3">
          <p className="min-w-0 flex-1 basis-56 text-ink-secondary">
            {editor.hasDraft
              ? "Loading builder rules will replace your draft below."
              : live.kind === "custom"
                ? "This channel uses custom instructions. Loading builder rules will replace them in the draft below."
                : "Review the rules for #" +
                  channel.slug +
                  " before you publish."}
          </p>
          <Button
            size="lg"
            variant="secondary"
            disabled={editor.disabled}
            onClick={() => editor.load(output.rules)}
          >
            Load into channel instructions
          </Button>
        </div>
      ) : null}
    </section>
  );
}
