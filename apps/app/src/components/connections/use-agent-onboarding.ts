"use client";

import {
  AGENT_PRESETS_BY_SLUG,
  isAgentPresetSlug,
  resolveAgentHarness,
  type AgentPresetSlug,
  type AgentPresetTransport,
  type CreateConnectionResponseDto,
  type ParticipantScopeDto,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import * as React from "react";
import {
  clampSelectedChannelIds,
  resolveAgentOnboardingDefaults,
  resolveEffectiveParticipantKind,
  selectEnrollableChannels,
  type WorkspaceMemberRole,
} from "../../lib/agent-onboarding-model";
import type { EphemeralSecretModalState } from "../../lib/connections-model";
import {
  createGuidedAgentConnection,
  issueGuidedAgentPat,
  runGuidedPatMintWithLock,
  type MutableBooleanRef,
} from "./agent-onboarding-api";

export interface CreatedAgentGuideState {
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly participantDisplayName: string;
  readonly presetSlug: AgentPresetSlug;
  readonly provider: string;
  readonly transport: AgentPresetTransport;
  readonly enrolledChannelIds: readonly string[];
}

export interface UseAgentOnboardingOptions {
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly initialPreset?: AgentPresetSlug | undefined;
  readonly initialTransport?: AgentPresetTransport | undefined;
  readonly onCreated?:
    | ((created: CreateConnectionResponseDto) => Promise<void> | void)
    | undefined;
  readonly enqueueSecret?:
    ((secret: EphemeralSecretModalState) => void) | undefined;
  readonly secretMintPendingRef?: MutableBooleanRef | undefined;
  readonly onSecretMintPendingChange?: ((pending: boolean) => void) | undefined;
  readonly onPatIssued?:
    ((connectionId: string) => Promise<void> | void) | undefined;
}

export function useAgentOnboarding({
  workspaceSlug,
  viewerRole,
  channels,
  initialPreset = "claude-code",
  initialTransport,
  onCreated,
  enqueueSecret,
  secretMintPendingRef,
  onSecretMintPendingChange,
  onPatIssued,
}: UseAgentOnboardingOptions) {
  const initialDefaults = resolveAgentOnboardingDefaults(
    initialPreset,
    viewerRole,
  );
  const enrollablePlan = React.useMemo(
    () => selectEnrollableChannels(channels, viewerRole),
    [channels, viewerRole],
  );

  const [presetSlug, setPresetSlug] =
    React.useState<AgentPresetSlug>(initialPreset);
  const [provider, setProvider] = React.useState<string>(
    initialDefaults.provider,
  );
  const [displayName, setDisplayName] = React.useState("");
  const [participantKind, setParticipantKind] = React.useState<
    "agent" | "service"
  >(initialDefaults.participantKind);
  const [transport, setTransport] = React.useState<AgentPresetTransport>(
    initialTransport ?? initialDefaults.transport,
  );
  const [destinationUrl, setDestinationUrl] = React.useState("");
  const [joinGeneral, setJoinGeneral] = React.useState(
    initialDefaults.joinGeneral,
  );
  const [selectedChannelIds, setSelectedChannelIds] = React.useState<
    readonly string[]
  >([]);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);
  const [createdGuide, setCreatedGuide] =
    React.useState<CreatedAgentGuideState | null>(null);
  const [mintingPat, setMintingPat] = React.useState(false);
  const mintingPatRef = React.useRef(false);
  const [mintPatError, setMintPatError] = React.useState<{
    readonly connectionId: string;
    readonly message: string;
  } | null>(null);

  const effectiveParticipantKind = resolveEffectiveParticipantKind(
    viewerRole,
    participantKind,
  );

  const handleSelectPreset = React.useCallback(
    (nextSlug: AgentPresetSlug) => {
      const defaults = resolveAgentOnboardingDefaults(nextSlug, viewerRole);
      setPresetSlug(defaults.provider);
      setProvider(defaults.provider);
      setTransport(defaults.transport);
      setCreateError(null);
    },
    [viewerRole],
  );

  const handleProviderChange = React.useCallback((nextValue: string) => {
    if (isAgentPresetSlug(nextValue)) {
      setPresetSlug(nextValue);
      setProvider(nextValue);
      setTransport(AGENT_PRESETS_BY_SLUG[nextValue].defaultTransport);
      return;
    }
    const entry = resolveAgentHarness(nextValue);
    if (entry !== undefined) {
      setProvider(entry.slug);
      setPresetSlug("custom");
    }
  }, []);

  const handleToggleChannel = React.useCallback(
    (conversationId: string, checked: boolean) => {
      setSelectedChannelIds((current) => {
        const next = checked
          ? [...current, conversationId]
          : current.filter((item) => item !== conversationId);
        return clampSelectedChannelIds(next, enrollablePlan);
      });
    },
    [enrollablePlan],
  );

  const handleCreateSubmit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (creating) return;
      setCreateError(null);
      setMintPatError(null);
      const trimmedName = displayName.trim();
      if (trimmedName === "") {
        setCreateError("Display name is required.");
        return;
      }
      const trimmedDestination = destinationUrl.trim();
      const clampedChannels = clampSelectedChannelIds(
        selectedChannelIds,
        enrollablePlan,
      );
      setCreating(true);
      try {
        const outcome = await createGuidedAgentConnection(workspaceSlug, {
          displayName: trimmedName,
          participantKind: effectiveParticipantKind,
          transport,
          provider,
          ...(trimmedDestination !== ""
            ? { destinationUrl: trimmedDestination }
            : {}),
          ...(effectiveParticipantKind === "agent"
            ? {
                joinGeneral,
                ...(clampedChannels.length > 0
                  ? { channelIds: clampedChannels }
                  : {}),
              }
            : {}),
        });
        if (!outcome.ok) {
          setCreateError(outcome.error);
          return;
        }
        setDisplayName("");
        setDestinationUrl("");
        setSelectedChannelIds([]);
        if (outcome.data.participantKind === "agent") {
          const resolvedSlug = isAgentPresetSlug(outcome.data.provider)
            ? outcome.data.provider
            : "custom";
          setCreatedGuide({
            workspaceId: outcome.data.workspaceId,
            connectionId: outcome.data.connectionId,
            participantDisplayName: outcome.data.participantDisplayName,
            presetSlug: resolvedSlug,
            provider: outcome.data.provider,
            transport: outcome.data.transport,
            enrolledChannelIds: outcome.data.enrolledChannelIds ?? [],
          });
        } else {
          setCreatedGuide(null);
        }
        await onCreated?.(outcome.data);
      } finally {
        setCreating(false);
      }
    },
    [
      creating,
      displayName,
      destinationUrl,
      selectedChannelIds,
      enrollablePlan,
      workspaceSlug,
      effectiveParticipantKind,
      transport,
      provider,
      joinGeneral,
      onCreated,
    ],
  );

  const handleMintRecommendedPat = React.useCallback(
    async (
      connectionId: string,
      scopes: readonly ParticipantScopeDto[],
      agentDisplayName: string,
    ): Promise<void> => {
      setMintPatError(null);
      await runGuidedPatMintWithLock({
        localLockRef: mintingPatRef,
        sharedLockRef: secretMintPendingRef,
        onPendingChange: setMintingPat,
        onSharedPendingChange: onSecretMintPendingChange,
        execute: () => issueGuidedAgentPat(workspaceSlug, connectionId, scopes),
        onSuccess: async (issued) => {
          enqueueSecret?.({
            title: `Bearer PAT for ${agentDisplayName}`,
            description:
              "Copy this token now. It is shown once and never stored in browser storage.",
            value: issued.rawToken,
            hint: `Token ending in ...${issued.tokenHint}`,
          });
          await onPatIssued?.(connectionId);
        },
        onError: (message) => setMintPatError({ connectionId, message }),
      });
    },
    [
      enqueueSecret,
      onPatIssued,
      onSecretMintPendingChange,
      secretMintPendingRef,
      workspaceSlug,
    ],
  );

  const getMintPatError = React.useCallback(
    (connectionId: string): string | null =>
      mintPatError !== null && mintPatError.connectionId === connectionId
        ? mintPatError.message
        : null,
    [mintPatError],
  );

  const clearMintPatError = React.useCallback(() => {
    setMintPatError(null);
  }, []);

  const resetGuideAndErrors = React.useCallback(() => {
    setCreatedGuide(null);
    setCreateError(null);
    setMintPatError(null);
  }, []);

  return {
    enrollablePlan,
    presetSlug,
    provider,
    selectedPreset: AGENT_PRESETS_BY_SLUG[presetSlug],
    handleSelectPreset,
    handleProviderChange,
    displayName,
    setDisplayName,
    participantKind: effectiveParticipantKind,
    participantKindLocked: viewerRole === "member",
    setParticipantKind: (nextKind: "agent" | "service") =>
      setParticipantKind(resolveEffectiveParticipantKind(viewerRole, nextKind)),
    transport,
    setTransport,
    destinationUrl,
    setDestinationUrl,
    joinGeneral,
    setJoinGeneral,
    selectedChannelIds,
    handleToggleChannel,
    creating,
    createError,
    handleCreateSubmit,
    createdGuide,
    dismissCreatedGuide: () => setCreatedGuide(null),
    mintingPat,
    mintPatError: mintPatError?.message ?? null,
    getMintPatError,
    clearMintPatError,
    resetGuideAndErrors,
    handleMintRecommendedPat,
  };
}
