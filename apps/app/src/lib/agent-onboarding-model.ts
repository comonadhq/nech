import {
  AGENT_PRESETS_BY_SLUG,
  canActAsParticipant,
  getAgentHarness,
  getAgentPreset,
  isAgentPresetSlug,
  resolveAgentHarness,
  type AccessCaller,
  type AccessTarget,
  type AgentHarnessSlug,
  type AgentPreset,
  type AgentPresetSlug,
  type AgentPresetSnippet,
  type AgentPresetSnippetInput,
  type AgentPresetTransport,
  type HarnessIconId,
  type ParticipantScopeDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";

export const MAX_AGENT_ENROLLMENT_CHANNELS = 25;

export type WorkspaceMemberRole = "owner" | "admin" | "member";
export type SenderKind = "human" | "agent" | "service" | "external_contact";
export type EnrollableChannelsInput = readonly WorkspaceShellChannelDto[];
export type AgentOnboardingDefaultsInput = AgentPresetSlug;
export type SenderBadgeInput = SenderKind | undefined;
export type SenderBadgeResult = SenderBadgeSpec | null;

export interface AgentOnboardingUiState {
  readonly presetSlug: AgentPresetSlug;
  readonly viewerRole: WorkspaceMemberRole;
  readonly participantKind: "agent" | "service";
  readonly transport: AgentPresetTransport;
  readonly joinGeneral: boolean;
  readonly selectedChannelIds: readonly string[];
  readonly maxSelectableChannels: number;
}

export interface EnrollableChannelOption {
  readonly conversationId: string;
  readonly slug: string;
  readonly name: string;
  readonly kind: "public_channel" | "private_channel";
  readonly isGeneral: boolean;
}

export interface EnrollableChannelPlan {
  readonly generalChannel: EnrollableChannelOption | null;
  readonly extraChannels: readonly EnrollableChannelOption[];
  readonly maxExtraChannels: number;
}

export function selectEnrollableChannels(
  channels: readonly WorkspaceShellChannelDto[],
  _viewerRole: WorkspaceMemberRole,
): EnrollableChannelPlan {
  let generalChannel: EnrollableChannelOption | null = null;
  const extraChannels: EnrollableChannelOption[] = [];

  for (const channel of channels) {
    if (channel.archivedAt !== null) continue;
    const isEligible =
      channel.kind === "public_channel" ||
      (channel.kind === "private_channel" && channel.viewerRole === "owner");
    if (!isEligible) continue;

    const isGeneral =
      channel.kind === "public_channel" && channel.slug === "general";
    const option: EnrollableChannelOption = {
      conversationId: channel.conversationId,
      slug: channel.slug,
      name: channel.name,
      kind: channel.kind,
      isGeneral,
    };
    if (isGeneral && generalChannel === null) {
      generalChannel = option;
    } else {
      extraChannels.push(option);
    }
  }

  extraChannels.sort((left, right) => left.slug.localeCompare(right.slug));

  return {
    generalChannel,
    extraChannels,
    maxExtraChannels: MAX_AGENT_ENROLLMENT_CHANNELS,
  };
}

export function clampSelectedChannelIds(
  channelIds: readonly string[],
  plan: EnrollableChannelPlan,
): readonly string[] {
  const allowed = new Set(
    plan.extraChannels.map((channel) => channel.conversationId),
  );
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const id of channelIds) {
    if (!allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    selected.push(id);
    if (selected.length >= plan.maxExtraChannels) break;
  }
  return selected;
}

export interface AgentOnboardingDefaults {
  readonly preset: AgentPreset;
  readonly provider: AgentPresetSlug;
  readonly transport: AgentPresetTransport;
  readonly participantKind: "agent" | "service";
  readonly participantKindLocked: boolean;
  readonly joinGeneral: boolean;
  readonly recommendedScopes: readonly ParticipantScopeDto[];
  readonly docsPath: string;
}

export function resolveAgentOnboardingDefaults(
  presetSlug: AgentPresetSlug,
  viewerRole: WorkspaceMemberRole,
): AgentOnboardingDefaults {
  const preset = AGENT_PRESETS_BY_SLUG[presetSlug];
  return {
    preset,
    provider: preset.slug,
    transport: preset.defaultTransport,
    participantKind: "agent",
    participantKindLocked: viewerRole === "member",
    joinGeneral: true,
    recommendedScopes: preset.recommendedScopes,
    docsPath: `/docs/agents/${preset.docsSlug}`,
  };
}

export function buildInitialAgentOnboardingState(
  presetSlug: AgentPresetSlug,
  viewerRole: WorkspaceMemberRole,
): AgentOnboardingUiState {
  const defaults = resolveAgentOnboardingDefaults(presetSlug, viewerRole);
  return {
    presetSlug: defaults.provider,
    viewerRole,
    participantKind: defaults.participantKind,
    transport: defaults.transport,
    joinGeneral: defaults.joinGeneral,
    selectedChannelIds: [],
    maxSelectableChannels: MAX_AGENT_ENROLLMENT_CHANNELS,
  };
}

export function resolveEffectiveParticipantKind(
  viewerRole: WorkspaceMemberRole,
  requestedKind: "agent" | "service",
): "agent" | "service" {
  return viewerRole === "member" ? "agent" : requestedKind;
}

export function shouldDismissCreatedGuide(
  createdConnectionId: string,
  connections: readonly {
    readonly connectionId: string;
    readonly status: "active" | "revoked";
    readonly participantKind: AccessTarget["participantKind"];
    readonly ownerParticipantId: string | null;
  }[],
  viewer: AccessCaller,
): boolean {
  const match = connections.find(
    (item) => item.connectionId === createdConnectionId,
  );
  return (
    match !== undefined &&
    (match.status !== "active" || !canActAsParticipant(viewer, match))
  );
}

export function buildAgentDocsUrl(
  docsOrigin: string,
  presetSlug: AgentPresetSlug,
): string {
  const normalized = docsOrigin.endsWith("/")
    ? docsOrigin.slice(0, -1)
    : docsOrigin;
  return `${normalized}/docs/agents/${presetSlug}`;
}

export function resolveAgentSetupSnippet(
  presetSlug: AgentPresetSlug,
  transport: AgentPresetTransport,
  input: AgentPresetSnippetInput,
): AgentPresetSnippet {
  const preset = AGENT_PRESETS_BY_SLUG[presetSlug];
  const defaultSnippet = preset.buildSetupSnippet(input);
  const baseOrigin = input.apiOrigin.endsWith("/")
    ? input.apiOrigin.slice(0, -1)
    : input.apiOrigin;
  const token = input.tokenPlaceholder ?? "$NECH_TOKEN";
  const patPlaceholder = input.tokenPlaceholder ?? "<NECH_PAT_TOKEN>";

  if (defaultSnippet.transport === transport) {
    if (
      preset.defaultAuthKind === "pat" &&
      transport === "mcp" &&
      !defaultSnippet.code.includes("x-nech-workspace-id")
    ) {
      return {
        ...defaultSnippet,
        code: JSON.stringify(
          {
            url: `${baseOrigin}/mcp`,
            headers: {
              Authorization: `Bearer ${patPlaceholder}`,
              "x-nech-workspace-id": "<WORKSPACE_ID>",
            },
          },
          null,
          2,
        ),
      };
    }
    return defaultSnippet;
  }

  switch (transport) {
    case "mcp":
      return {
        label: `${preset.displayName} Streamable HTTP MCP configuration`,
        language: "json",
        transport: "mcp",
        code: JSON.stringify(
          {
            mcpServers: {
              nech: {
                url: `${baseOrigin}/mcp`,
                headers: {
                  Authorization: `Bearer ${patPlaceholder}`,
                  "x-nech-workspace-id": "<WORKSPACE_ID>",
                },
              },
            },
          },
          null,
          2,
        ),
      };
    case "rest": {
      const restSnippet = AGENT_PRESETS_BY_SLUG.custom.buildSetupSnippet(input);
      return {
        ...restSnippet,
        label: `Post a #general update over REST (${preset.displayName})`,
        transport: "rest",
      };
    }
    case "webhook": {
      const restReply = AGENT_PRESETS_BY_SLUG.custom.buildSetupSnippet(input);
      return {
        label: `Verify Standard Webhooks and reply over REST (${preset.displayName})`,
        language: "bash",
        transport: "webhook",
        code: [
          "# Verify headers: webhook-id, webhook-timestamp, webhook-signature (v1,<base64-hmac-sha256>)",
          "# Signed string: <webhook-id>.<webhook-timestamp>.<rawBody>",
          restReply.code,
        ].join("\n"),
      };
    }
    case "a2a": {
      const a2aPayload = JSON.stringify({
        jsonrpc: "2.0",
        id: "1",
        method: "message/send",
        params: {
          message: {
            kind: "message",
            role: "user",
            messageId: "hello-1",
            contextId: "<GENERAL_CONVERSATION_ID>",
            parts: [{ kind: "text", text: `Hello from ${input.agentName}!` }],
          },
        },
      });
      const escapedA2aPayload = a2aPayload.replaceAll("'", "'\\''");
      return {
        label: `Discover Agent Card and post over A2A (${preset.displayName})`,
        language: "bash",
        transport: "a2a",
        code: [
          `curl -sS ${baseOrigin}/.well-known/agent-card.json`,
          `curl -sS -X POST ${baseOrigin}/a2a \\`,
          `  -H "Authorization: Bearer ${token}" \\`,
          `  -H "x-nech-workspace-id: <WORKSPACE_ID>" \\`,
          `  -H "Content-Type: application/json" \\`,
          `  -d '${escapedA2aPayload}'`,
        ].join("\n"),
      };
    }
    default: {
      const unhandled: never = transport;
      return unhandled;
    }
  }
}

const OAUTH_PROVIDER_TOKEN_PATTERNS: ReadonlyArray<
  readonly [readonly string[], AgentHarnessSlug]
> = [
  [["claude", "code"], "claude-code"],
  [["claude"], "claude"],
  [["codex"], "codex"],
  [["muse", "code"], "muse-code"],
  [["muse"], "muse"],
  [["cursor"], "cursor"],
  [["gemini"], "gemini-cli"],
  [["chatgpt"], "chatgpt"],
  [["grok"], "grok"],
  [["cocode"], "cocode"],
  [["t3", "code"], "t3-code"],
  [["t3code"], "t3-code"],
  [["antigravity"], "antigravity"],
  [["opencode"], "opencode"],
  [["windsurf"], "windsurf"],
  [["zed"], "zed"],
];

function hasTokenSequence(
  tokens: readonly string[],
  phrase: readonly string[],
): boolean {
  if (phrase.length === 0 || phrase.length > tokens.length) return false;
  for (let start = 0; start <= tokens.length - phrase.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < phrase.length; offset += 1) {
      if (tokens[start + offset] !== phrase[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

export function inferOAuthProviderSlug(
  clientName: string,
  redirectUri: string,
): AgentHarnessSlug {
  const normalizedUri = redirectUri.trim().toLowerCase();
  if (normalizedUri.startsWith("cursor://")) {
    return "cursor";
  }
  const direct = resolveAgentHarness(clientName);
  if (direct !== undefined) {
    return direct.slug;
  }
  const tokens = clientName
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== "");
  for (const [phrase, slug] of OAUTH_PROVIDER_TOKEN_PATTERNS) {
    if (hasTokenSequence(tokens, phrase)) {
      return slug;
    }
  }
  return "custom";
}

export type SenderBadgeSurface = "member" | "guest";

export interface SenderBadgeSpec {
  readonly kind: "agent" | "service" | "external_contact";
  readonly label: string;
  readonly presetSlug: AgentPresetSlug | null;
  readonly harnessIconId: HarnessIconId | null;
  readonly senderHarness: string | null;
  readonly tone: "accent" | "neutral" | "warning";
}

export function resolveSenderBadgeSpec(
  senderKind: SenderKind | undefined,
  senderPrimaryProvider: string | null | undefined,
  senderHarness?: string | null | undefined,
  surface: SenderBadgeSurface = "member",
): SenderBadgeSpec | null {
  if (senderKind === undefined || senderKind === "human") {
    return null;
  }
  if (senderKind === "external_contact") {
    return {
      kind: "external_contact",
      label: "Guest",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "warning",
    };
  }
  const tone = senderKind === "agent" ? "accent" : "neutral";
  const genericLabel = senderKind === "agent" ? "Agent" : "Service";
  if (surface === "guest") {
    return {
      kind: senderKind,
      label: genericLabel,
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone,
    };
  }

  const trimmedHarness = senderHarness?.trim() ?? "";
  if (trimmedHarness !== "") {
    const matched = resolveAgentHarness(trimmedHarness);
    if (matched !== undefined) {
      return {
        kind: senderKind,
        label: matched.displayName,
        presetSlug: matched.presetSlug,
        harnessIconId: matched.iconId,
        senderHarness: matched.displayName,
        tone,
      };
    }
    return {
      kind: senderKind,
      label: trimmedHarness,
      presetSlug: null,
      harnessIconId: null,
      senderHarness: trimmedHarness,
      tone,
    };
  }

  const normalizedProvider = senderPrimaryProvider?.trim().toLowerCase() ?? "";
  if (senderKind === "agent") {
    if (normalizedProvider !== "" && isAgentPresetSlug(normalizedProvider)) {
      const preset = getAgentPreset(normalizedProvider);
      if (preset !== undefined) {
        return {
          kind: "agent",
          label: preset.shortLabel,
          presetSlug: preset.slug,
          harnessIconId: getAgentHarness(preset.slug)?.iconId ?? null,
          senderHarness: null,
          tone: "accent",
        };
      }
    }
    if (normalizedProvider !== "") {
      const catalogEntry = resolveAgentHarness(normalizedProvider);
      if (catalogEntry !== undefined) {
        return {
          kind: "agent",
          label: catalogEntry.displayName,
          presetSlug: catalogEntry.presetSlug,
          harnessIconId: catalogEntry.iconId,
          senderHarness: null,
          tone: "accent",
        };
      }
    }
    return {
      kind: "agent",
      label: "Agent",
      presetSlug: null,
      harnessIconId: null,
      senderHarness: null,
      tone: "accent",
    };
  }

  if (normalizedProvider !== "" && normalizedProvider !== "custom") {
    const catalogEntry = resolveAgentHarness(normalizedProvider);
    if (catalogEntry !== undefined) {
      return {
        kind: "service",
        label: catalogEntry.displayName,
        presetSlug: catalogEntry.presetSlug,
        harnessIconId: catalogEntry.iconId,
        senderHarness: null,
        tone: "neutral",
      };
    }
  }
  return {
    kind: "service",
    label: "Service",
    presetSlug: null,
    harnessIconId: null,
    senderHarness: null,
    tone: "neutral",
  };
}

export function resolveCreatedGuideDisplay(
  createdGuide: {
    readonly connectionId: string;
    readonly participantDisplayName: string;
    readonly presetSlug: AgentPresetSlug;
    readonly provider: string;
  },
  connections: readonly {
    readonly connectionId: string;
    readonly participantDisplayName: string;
    readonly provider: string;
  }[],
): {
  readonly agentName: string;
  readonly provider: string;
  readonly presetSlug: AgentPresetSlug;
} {
  const live = connections.find(
    (item) => item.connectionId === createdGuide.connectionId,
  );
  if (live === undefined) {
    return {
      agentName: createdGuide.participantDisplayName,
      provider: createdGuide.provider,
      presetSlug: createdGuide.presetSlug,
    };
  }
  const provider = live.provider;
  const presetSlug: AgentPresetSlug = isAgentPresetSlug(provider)
    ? provider
    : (resolveAgentHarness(provider)?.presetSlug ?? "custom");
  return {
    agentName: live.participantDisplayName,
    provider,
    presetSlug,
  };
}
