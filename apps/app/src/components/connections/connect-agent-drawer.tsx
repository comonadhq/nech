"use client";

import type {
  CreateConnectionResponseDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
import {
  Button,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@nech/ui";
import { ArrowRight, X } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import type { WorkspaceMemberRole } from "../../lib/agent-onboarding-model";
import { DEFAULT_API_BASE_URL, DEFAULT_DOCS_ORIGIN } from "../../lib/env";
import { useCopyOnce } from "../copy-once-dialog";
import { AgentSetupGuideCard } from "./agent-setup-guide-card";
import { CreateConnectionCard } from "./create-connection-card";
import { useAgentOnboarding } from "./use-agent-onboarding";

export interface ConnectAgentDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspaceSlug: string;
  readonly viewerRole: WorkspaceMemberRole;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly apiOrigin?: string | undefined;
  readonly docsOrigin?: string | undefined;
  readonly onCreated?:
    | ((created: CreateConnectionResponseDto) => Promise<void> | void)
    | undefined;
}

export function ConnectAgentDrawer({
  open,
  onOpenChange,
  workspaceSlug,
  viewerRole,
  channels,
  apiOrigin = DEFAULT_API_BASE_URL,
  docsOrigin = DEFAULT_DOCS_ORIGIN,
  onCreated,
}: ConnectAgentDrawerProps): React.JSX.Element {
  const { enqueue, dialog: copyOnceDialog } = useCopyOnce();
  const onboarding = useAgentOnboarding({
    workspaceSlug,
    viewerRole,
    channels,
    initialPreset: "claude-code",
    enqueueSecret: enqueue,
    onCreated,
  });

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      onboarding.resetGuideAndErrors();
    }
    onOpenChange(nextOpen);
  };

  const encodedSlug = encodeURIComponent(workspaceSlug);

  return (
    <>
      <Drawer open={open} side="right" modal onOpenChange={handleOpenChange}>
        <DrawerBackdrop />
        <DrawerContent
          side="right"
          data-testid="connect-agent-drawer"
          className="w-[min(42rem,100vw)] max-w-none overflow-y-auto p-4 sm:p-6"
        >
          <div className="flex items-start justify-between gap-3 border-b border-edge pb-4">
            <div className="min-w-0 space-y-1">
              <DrawerTitle>Connect an agent</DrawerTitle>
              <DrawerDescription>
                Choose any of 10 agent clients, enroll it into #general, and
                copy its setup snippet and starter prompt.
              </DrawerDescription>
            </div>
            <DrawerClose
              aria-label="Close connect agent drawer"
              data-testid="close-connect-agent-drawer"
              className="h-8 w-8 shrink-0 px-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </DrawerClose>
          </div>

          <div className="mt-5 space-y-5">
            <CreateConnectionCard
              idPrefix="agents-drawer"
              title="Agent configuration"
              submitLabel="Connect agent"
              displayName={onboarding.displayName}
              setDisplayName={onboarding.setDisplayName}
              kind={onboarding.participantKind}
              setKind={onboarding.setParticipantKind}
              participantKindLocked={onboarding.participantKindLocked}
              transport={onboarding.transport}
              setTransport={onboarding.setTransport}
              provider={onboarding.provider}
              setProvider={onboarding.handleProviderChange}
              presetSlug={onboarding.presetSlug}
              onSelectPreset={onboarding.handleSelectPreset}
              docsOrigin={docsOrigin}
              enrollablePlan={onboarding.enrollablePlan}
              joinGeneral={onboarding.joinGeneral}
              setJoinGeneral={onboarding.setJoinGeneral}
              selectedChannelIds={onboarding.selectedChannelIds}
              onToggleChannel={onboarding.handleToggleChannel}
              destinationUrl={onboarding.destinationUrl}
              setDestinationUrl={onboarding.setDestinationUrl}
              creating={onboarding.creating}
              error={onboarding.createError}
              onSubmit={onboarding.handleCreateSubmit}
            />

            {onboarding.createdGuide !== null ? (
              <AgentSetupGuideCard
                key={onboarding.createdGuide.connectionId}
                workspaceId={onboarding.createdGuide.workspaceId}
                channels={channels.filter((item) =>
                  onboarding.createdGuide?.enrolledChannelIds.includes(
                    item.conversationId,
                  ),
                )}
                connectionId={onboarding.createdGuide.connectionId}
                agentName={onboarding.createdGuide.participantDisplayName}
                presetSlug={onboarding.createdGuide.presetSlug}
                provider={onboarding.createdGuide.provider}
                transport={onboarding.createdGuide.transport}
                workspaceSlug={workspaceSlug}
                apiOrigin={apiOrigin}
                docsOrigin={docsOrigin}
                enrolledChannelCount={
                  onboarding.createdGuide.enrolledChannelIds.length
                }
                mintingPat={onboarding.mintingPat}
                mintPatError={onboarding.getMintPatError(
                  onboarding.createdGuide.connectionId,
                )}
                onMintRecommendedPat={onboarding.handleMintRecommendedPat}
                onDismiss={onboarding.dismissCreatedGuide}
              />
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-4">
              <p className="text-xs text-ink-muted">
                Manage credentials, signing secrets, deliveries, and held wakes
                in Connections.
              </p>
              <Button
                variant="secondary"
                size="sm"
                render={<Link href={`/w/${encodedSlug}/connections`} />}
              >
                <span>Open Connections</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </DrawerContent>
      </Drawer>
      {copyOnceDialog}
    </>
  );
}
