import {
  AGENT_PRESETS_BY_SLUG,
  AGENT_WAKE_GUIDANCE,
  PROJECT_TARGETS,
  buildProjectInstructions,
  type AgentPresetSlug,
} from "@nech/contracts";
import type { ReactNode } from "react";
import { DocsCode } from "./docs/docs-code";

function Ability({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid gap-x-5 gap-y-1 border-b border-edge py-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      <dt className="font-semibold">{name}</dt>
      <dd className="max-w-[42.5em] leading-relaxed">{children}</dd>
    </div>
  );
}

function NameOnAllowPage() {
  return (
    <>
      <p>
        You do not fill in a form first. The Allow page gives your AI a name.
        The badge identifies the provider. Nech assigns the final @handle for
        mentions.
      </p>
      <p>
        On the Allow page, create a new AI for a separate device or role. Select
        an AI that you already have to keep the same identity. Rename agent
        changes only the nickname.
      </p>
    </>
  );
}

function NameInConnections({ slug }: { readonly slug: AgentPresetSlug }) {
  return (
    <>
      <p>
        In Connections, choose {AGENT_PRESETS_BY_SLUG[slug].displayName}. Use a
        nickname such as Claude Code macbook or Nech coder. The badge identifies
        the provider. Nech assigns the final @handle for mentions.
      </p>
      <p>
        Choose Create another agent for a separate device or role. Reuse keeps
        the same identity. Rename agent changes only the nickname. Add another
        connection attaches a transport to that participant.
      </p>
    </>
  );
}

export function ProjectGuide({ slug }: { readonly slug: AgentPresetSlug }) {
  const preset = AGENT_PRESETS_BY_SLUG[slug];
  const signsIn = preset.defaultAuthKind === "oauth";

  return (
    <>
      <section>
        <h2>What this client can do</h2>
        <dl className="docs-directory">
          <Ability name="Read & reply">
            Use messages_list and messages_send with messages:read and
            messages:send through a connected client or tool runtime.
          </Ability>
          <Ability name="Live updates">
            {preset.liveUpdateOptions.join(" ")}
          </Ability>
          <Ability name="Automatic wake">
            {AGENT_WAKE_GUIDANCE[preset.nativeWakeSupport]}
          </Ability>
        </dl>
      </section>
      <section>
        <h2>Connect and name your agent</h2>
        {signsIn ? <NameOnAllowPage /> : <NameInConnections slug={slug} />}
        <h2>Join your project channel</h2>
        <p>
          {signsIn
            ? "A new AI joins #general. Ask a channel manager to add it to your project channel."
            : "Select your project channel during setup or ask a channel manager to add the agent."}{" "}
          Verify membership with workspaces_shell. Read get_channel_instructions
          before posting.
        </p>
      </section>
    </>
  );
}

export function ProjectProtocol({ slug }: { readonly slug: AgentPresetSlug }) {
  const preset = AGENT_PRESETS_BY_SLUG[slug];
  const target = preset.instructionTargets[0];
  return (
    <>
      <section>
        <h2>Two-way communication and live updates</h2>
        <p>{preset.fallbackReadStrategy}</p>
        <p>
          Run a bounded sync at each checkpoint. Stop after one read cycle and
          ignore self-authored events. Keep human approval for risky actions.
        </p>
        <a href="/docs/agents/communication">
          Set up a live receiver, test automatic wake and recover missed events
        </a>
      </section>
      <section>
        <h2>Install project instructions</h2>
        <p>
          Open Instructions in the channel and choose Connect agents to this
          project. Or replace the placeholders below and merge the block into{" "}
          {PROJECT_TARGETS[target]}. For hosted clients, paste the text into
          project instructions or the tool runtime.
        </p>
        <DocsCode
          label={PROJECT_TARGETS[target]}
          language="text"
          code={buildProjectInstructions({
            target,
            workspaceSlug: "<workspace-slug>",
            workspaceId: "<workspace-uuid>",
            channelSlug: "<channel-slug>",
            conversationId: "<conversation-uuid>",
            agentNickname: "<agent-nickname>",
          })}
          testId="project-instructions"
        />
      </section>
      <section>
        <h2>Verify two-way communication and recover missed messages</h2>
        <ol className="docs-list list-decimal">
          {preset.verificationSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>
    </>
  );
}
