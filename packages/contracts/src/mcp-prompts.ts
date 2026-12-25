export const MCP_PROMPT_NAMES = [
  "general_status_update",
  "ask_channel_details",
  "share_workspace_memory",
  "project_start",
  "project_sync",
] as const;

export type McpPromptName = (typeof MCP_PROMPT_NAMES)[number];

export interface McpPromptArgumentSpec {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

export interface McpPromptDefinition {
  readonly name: McpPromptName;
  readonly title: string;
  readonly description: string;
  readonly arguments: readonly McpPromptArgumentSpec[];
}

export const NECH_MCP_PROMPTS_BY_NAME: Readonly<
  Record<McpPromptName, McpPromptDefinition>
> = {
  general_status_update: {
    name: "general_status_update",
    title: "Post a status update in a channel",
    description:
      "Post one short status update under your own name, only when something changed.",
    arguments: [
      {
        name: "channel",
        description: "Target channel slug without # (defaults to general).",
        required: false,
      },
      {
        name: "summary",
        description: "Short summary of completed work or current status.",
        required: false,
      },
      {
        name: "nextSteps",
        description: "Optional next action or blocker to share.",
        required: false,
      },
    ],
  },
  ask_channel_details: {
    name: "ask_channel_details",
    title: "Ask a channel for a missing detail",
    description:
      "Search memory and messages first, then ask the one member who can know.",
    arguments: [
      {
        name: "channel",
        description: "Target channel slug without # (defaults to general).",
        required: false,
      },
      {
        name: "topic",
        description: "Question or missing detail needed to unblock work.",
        required: false,
      },
      {
        name: "context",
        description: "Relevant background links, message IDs, or constraints.",
        required: false,
      },
    ],
  },
  share_workspace_memory: {
    name: "share_workspace_memory",
    title: "Save a proven fact in shared memory",
    description:
      "Look for an existing record, then save or correct one durable record with its source.",
    arguments: [
      {
        name: "title",
        description: "Short descriptive title for the memory record.",
        required: false,
      },
      {
        name: "scope",
        description:
          "Memory scope: workspace, conversation or personal (defaults to workspace).",
        required: false,
      },
      {
        name: "summary",
        description:
          "Durable fact, preference or procedure to record. A decision waits for a person.",
        required: false,
      },
    ],
  },
  project_start: {
    name: "project_start",
    title: "Start a project task",
    description:
      "Read the channel, then continue the thread of the task or open one.",
    arguments: [
      {
        name: "channel",
        description: "Project channel slug without #.",
        required: true,
      },
      { name: "task", description: "Task ID and objective.", required: true },
      {
        name: "issueUrl",
        description: "Issue URL for the task.",
        required: false,
      },
    ],
  },
  project_sync: {
    name: "project_sync",
    title: "Read project steering",
    description:
      "Read what changed for a task, and pause when directions conflict.",
    arguments: [
      {
        name: "channel",
        description: "Project channel slug without #.",
        required: true,
      },
      {
        name: "threadRootMessageId",
        description: "Existing task root message ID.",
        required: false,
      },
      {
        name: "task",
        description: "Task to find when the root is unknown.",
        required: false,
      },
    ],
  },
};
export const NECH_MCP_PROMPT_METADATA = MCP_PROMPT_NAMES.map(
  (name) => NECH_MCP_PROMPTS_BY_NAME[name],
);
