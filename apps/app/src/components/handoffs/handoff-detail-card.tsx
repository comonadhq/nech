"use client";

import type { GetHandoffResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ScrollArea,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import { Package } from "lucide-react";
import * as React from "react";
import { handoffStatusTone } from "../../lib/m4-client-model";
import { HandoffExportsTab } from "./handoff-exports-tab";
import { HandoffOverviewTab } from "./handoff-overview-tab";
import { isHandoffDetailTab, type HandoffDetailTab } from "./handoffs-model";

interface HandoffDetailCardProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly activeDetail: GetHandoffResponseDto | null;
  readonly loadingDetail: boolean;
  readonly detailTab: HandoffDetailTab;
  readonly actionError: string | null;
  readonly actionNotice: string | null;
  readonly busyAction: boolean;
  readonly transitionNote: string;
  readonly resultSummary: string;
  readonly onDetailTabChange: (tab: HandoffDetailTab) => void;
  readonly onTransitionNoteChange: (value: string) => void;
  readonly onResultSummaryChange: (value: string) => void;
  readonly onExportZip: (handoffId: string) => void;
  readonly onRefreshDetail: () => void;
  readonly onTransition: (
    handoffId: string,
    action: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => void;
}

export function HandoffDetailCard({
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  activeDetail,
  loadingDetail,
  detailTab,
  actionError,
  actionNotice,
  busyAction,
  transitionNote,
  resultSummary,
  onDetailTabChange,
  onTransitionNoteChange,
  onResultSummaryChange,
  onExportZip,
  onRefreshDetail,
  onTransition,
}: HandoffDetailCardProps): React.JSX.Element {
  const ho = activeDetail?.handoff ?? null;

  return (
    <section
      aria-label="Selected handoff details"
      className="space-y-4 lg:col-span-7"
    >
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                {ho !== null ? ho.title : "Handoff details"}
              </CardTitle>
              {ho !== null ? (
                <CardDescription>
                  {ho.senderDisplayName ?? ho.senderParticipantId} -&gt;{" "}
                  {ho.recipientDisplayName ?? ho.recipientParticipantId}
                </CardDescription>
              ) : null}
            </div>
            {ho !== null ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={busyAction}
                data-testid="export-handoff-zip-button"
                onClick={() => onExportZip(ho.id)}
              >
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export ZIP</span>
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {actionError !== null ? (
            <Alert tone="danger">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          ) : null}
          {actionNotice !== null ? (
            <Alert tone="success">
              <AlertDescription>{actionNotice}</AlertDescription>
            </Alert>
          ) : null}

          {loadingDetail && activeDetail === null ? (
            <p className="text-sm text-ink-muted">Loading handoff...</p>
          ) : ho === null || activeDetail === null ? (
            <p className="text-sm text-ink-muted">
              Select a handoff to view live-evaluated evidence, preview
              HANDOFF.md, or export a deterministic ZIP bundle.
            </p>
          ) : (
            <div className="space-y-4" data-testid="handoff-detail">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={handoffStatusTone(ho.status)}
                  data-testid="handoff-detail-status"
                >
                  {ho.status}
                </Badge>
                <Badge tone="neutral">
                  {activeDetail.manifest.schemaVersion}
                </Badge>
                {activeDetail.manifest.redactedItemCount > 0 ? (
                  <Badge tone="warning" data-testid="redacted-count-badge">
                    {activeDetail.manifest.redactedItemCount} redacted
                  </Badge>
                ) : null}
              </div>

              <Tabs
                value={detailTab}
                onValueChange={(val) => {
                  if (isHandoffDetailTab(val)) onDetailTabChange(val);
                }}
              >
                <TabsList aria-label="Handoff sections">
                  <TabsTab value="overview">Overview</TabsTab>
                  <TabsTab value="markdown">HANDOFF.md</TabsTab>
                  <TabsTab value="manifest">Manifest JSON</TabsTab>
                  <TabsTab value="exports">
                    ZIP Exports ({activeDetail.exports.length})
                  </TabsTab>
                </TabsList>

                <TabsPanel value="overview">
                  <HandoffOverviewTab
                    workspaceSlug={workspaceSlug}
                    viewerParticipantId={viewerParticipantId}
                    canManageWorkspace={canManageWorkspace}
                    activeDetail={activeDetail}
                    busyAction={busyAction}
                    transitionNote={transitionNote}
                    resultSummary={resultSummary}
                    onTransitionNoteChange={onTransitionNoteChange}
                    onResultSummaryChange={onResultSummaryChange}
                    onTransition={onTransition}
                  />
                </TabsPanel>

                <TabsPanel value="markdown" className="mt-4">
                  <ScrollArea className="max-h-96 rounded-lg border border-edge bg-surface-subtle">
                    <pre
                      data-testid="handoff-markdown-preview"
                      className="overflow-x-auto whitespace-pre-wrap break-words p-3 font-mono text-xs text-ink"
                    >
                      {activeDetail.markdown}
                    </pre>
                  </ScrollArea>
                </TabsPanel>

                <TabsPanel value="manifest" className="mt-4">
                  <ScrollArea className="max-h-96 rounded-lg border border-edge bg-surface-subtle">
                    <pre
                      data-testid="handoff-manifest-preview"
                      className="overflow-x-auto whitespace-pre-wrap break-words p-3 font-mono text-xs text-ink"
                    >
                      {JSON.stringify(activeDetail.manifest, null, 2)}
                    </pre>
                  </ScrollArea>
                </TabsPanel>

                <TabsPanel value="exports">
                  <HandoffExportsTab
                    workspaceSlug={workspaceSlug}
                    handoffId={ho.id}
                    exports={activeDetail.exports}
                    onRefresh={onRefreshDetail}
                  />
                </TabsPanel>
              </Tabs>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
