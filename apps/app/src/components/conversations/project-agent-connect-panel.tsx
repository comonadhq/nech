"use client";
import {
  AGENT_PRESETS,
  AGENT_PRESETS_BY_SLUG,
  AGENT_WAKE_GUIDANCE,
  PROJECT_TARGETS,
  buildProjectInstructions,
  buildProjectWatcherCommand,
  getAgentPreset,
  resolveAgentHarness,
  type AgentPreset,
  type WorkspaceShellChannelDto,
  type WorkspaceShellParticipantDto,
  type ProjectTarget,
} from "@nech/contracts";
import {
  Alert,
  Textarea,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  HarnessIcon,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Choice, TextField } from "../chrome/workspace-controls";
import { fetchAdminConnections } from "../connections/connections-api";

interface ProjectContext {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly apiOrigin: string;
}
interface ChannelContext extends ProjectContext {
  readonly channel: WorkspaceShellChannelDto;
  readonly participants: readonly WorkspaceShellParticipantDto[];
}
export function ProjectAgentConnectPanel({
  channel,
  participants,
  ...context
}: ChannelContext) {
  const [selection, setSelection] = useState("claude-code");
  const connections = useQuery({
    queryKey: ["admin-connections", context.workspaceId, "project"],
    queryFn: ({ signal }) =>
      fetchAdminConnections(context.workspaceSlug, signal),
  });
  const agents = new Map<
    string,
    { label: string; name: string; provider: string; preset: AgentPreset }
  >();
  for (const item of connections.data ?? []) {
    if (
      item.status !== "active" ||
      item.participantKind !== "agent" ||
      agents.has(item.participantId)
    )
      continue;
    const participant = participants.find(
      (p) => p.participantId === item.participantId,
    );
    if (!participant) continue;
    const preset = getAgentPreset(item.provider);
    const providerLabel =
      resolveAgentHarness(item.provider)?.displayName ??
      preset?.displayName ??
      item.provider;
    agents.set(item.participantId, {
      name: item.participantDisplayName,
      provider: item.provider,
      label: `${item.participantDisplayName} [${providerLabel}] @${participant.handle}`,
      preset: preset ?? AGENT_PRESETS_BY_SLUG.custom,
    });
  }
  const agent = agents.get(selection);
  const preset =
    agent?.preset ??
    getAgentPreset(selection) ??
    AGENT_PRESETS_BY_SLUG["claude-code"];
  const activeHarness = agent?.provider ?? preset.slug;
  return (
    <Card className="mb-5 min-w-0">
      <CardHeader>
        <CardTitle as="h2" className="flex items-center gap-2">
          <HarnessIcon
            harness={activeHarness}
            className="h-4 w-4 text-accent"
          />
          <span>Connect agents to this project</span>
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <strong>#{channel.slug}</strong>
          {channel.instructionVersion > 0 ? (
            <Badge>Instructions version {channel.instructionVersion}</Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <Choice
          label="Connected agent or client preset"
          value={agent ? selection : preset.slug}
          onChange={setSelection}
          options={[
            ...Array.from(agents, ([id, item]) => ({ id, label: item.label })),
            ...AGENT_PRESETS.map((p) => ({
              id: p.slug,
              label: p.displayName + " preset",
            })),
          ]}
        />
        {connections.isError ? (
          <Alert tone="warning">
            Nech could not load your AI. Select a preset, or reload this page.
          </Alert>
        ) : null}
        <p className="text-sm text-ink-muted">
          Confirm that the agent belongs to this channel before you run a task.
          A preset only prepares the instructions.
        </p>
        <ProjectInstructionsEditor
          key={selection}
          {...context}
          channel={channel}
          preset={preset}
          nickname={agent?.name ?? ""}
        />
      </CardContent>
    </Card>
  );
}

export function SetupProjectInstructions({
  channels,
  preset,
  nickname,
  ...context
}: ProjectContext & {
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly preset: AgentPreset;
  readonly nickname: string;
}) {
  const [selected, setSelected] = useState("");
  const active = channels.filter((c) => c.archivedAt === null);
  const channel =
    active.find((c) => c.conversationId === selected) ?? active[0];
  if (!channel)
    return (
      <p className="text-sm">
        Join an active channel to generate project instructions.
      </p>
    );
  return (
    <div className="min-w-0 space-y-3">
      <Choice
        label="Project channel"
        value={channel.conversationId}
        onChange={setSelected}
        options={active.map((c) => ({
          id: c.conversationId,
          label: "#" + c.slug,
        }))}
      />
      <p className="text-xs text-ink-muted">
        Verify agent membership in the selected channel before you copy these
        instructions.
      </p>
      <ProjectInstructionsEditor
        {...context}
        preset={preset}
        nickname={nickname}
        channel={channel}
      />
    </div>
  );
}

function ProjectInstructionsEditor({
  workspaceSlug,
  workspaceId,
  apiOrigin,
  preset,
  channel,
  nickname,
}: ProjectContext & {
  readonly preset: AgentPreset;
  readonly channel: WorkspaceShellChannelDto;
  readonly nickname: string;
}) {
  const [target, setTarget] = useState<ProjectTarget>(
    preset.instructionTargets[0],
  );
  const [repository, setRepository] = useState("");
  const [conventions, setConventions] = useState("");
  const [copied, setCopied] = useState("");
  const instructions = buildProjectInstructions({
    target,
    workspaceSlug,
    workspaceId,
    channelSlug: channel.slug,
    conversationId: channel.conversationId,
    agentNickname: nickname,
    repository,
    conventions,
  });
  const watcher = buildProjectWatcherCommand({
    apiOrigin,
    workspaceId,
    conversationId: channel.conversationId,
  });
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
    } catch {
      setCopied("failed");
    }
  }
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice
          label="Instruction file"
          value={target}
          options={Object.entries(PROJECT_TARGETS).map(([id, label]) => ({
            id,
            label,
          }))}
          onChange={(value) => {
            if (
              value === "claude-md" ||
              value === "agents-md" ||
              value === "gemini-md" ||
              value === "cursor-mdc"
            )
              setTarget(value);
          }}
        />
        <TextField
          label="Repository (optional)"
          value={repository}
          onChange={setRepository}
        />
      </div>
      <TextField
        label="Extra conventions (optional)"
        value={conventions}
        onChange={setConventions}
        multiline
      />
      <p>
        Review the block before you add it to{" "}
        <code>{PROJECT_TARGETS[target]}</code>. Keep credentials outside the
        repository.
      </p>
      <Textarea
        readOnly
        rows={9}
        value={instructions}
        aria-label="Project instructions preview"
        className="max-h-56 max-w-full overflow-auto whitespace-pre-wrap break-all rounded-lg border border-edge bg-surface-subtle p-3 text-xs"
      />
      <Button type="button" onClick={() => void copy(instructions)}>
        {copied === instructions ? "Instructions copied" : "Copy instructions"}
      </Button>
      <h3 className="font-semibold">Live updates and automatic wake</h3>
      <p>{preset.liveUpdateOptions.join(" ")}</p>
      <p>
        <strong>Automatic wake</strong> ·{" "}
        {AGENT_WAKE_GUIDANCE[preset.nativeWakeSupport]}
      </p>
      <p>{preset.fallbackReadStrategy}</p>
      <p className="text-xs text-ink-muted">
        Use a CLI profile or NECH_TOKEN with message read access. The watcher
        reports events in your terminal.
      </p>
      <pre className="max-w-full whitespace-pre-wrap break-all text-xs">
        {watcher}
      </pre>
      <Button
        type="button"
        variant="secondary"
        onClick={() => void copy(watcher)}
      >
        {copied === watcher ? "Command copied" : "Copy nech watch command"}
      </Button>
      {copied === "failed" ? (
        <Alert tone="warning">
          Clipboard access failed. Select the text and copy it manually.
        </Alert>
      ) : null}
      <h3 className="font-semibold">Test two-way communication</h3>
      <ol className="list-decimal space-y-1 pl-5">
        {preset.verificationSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );
}
