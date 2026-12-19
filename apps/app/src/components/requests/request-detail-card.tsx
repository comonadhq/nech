"use client";

import type { GetRequestStatusResponseDto } from "@nech/contracts";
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
} from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import {
  isRequestTerminal,
  requestStatusTone,
} from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import { Choice, ConfirmAction } from "../workspace-chrome";
import { formatAssigneeLabel, formatPoolBadgeLabel } from "./requests-model";
import { RequestTimeline } from "./request-timeline";
import { RequestTransitionsPanel } from "./request-transitions-panel";

interface RequestDetailCardProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly participantNames: ReadonlyMap<string, string>;
  readonly activeDetail: GetRequestStatusResponseDto | null;
  readonly loadingDetail: boolean;
  readonly actionError: string | null;
  readonly actionNotice: string | null;
  readonly busyAction: boolean;
  readonly changed: boolean;
  readonly missing: boolean;
  readonly transitionNote: string;
  readonly responseText: string;
  readonly onTransitionNoteChange: (value: string) => void;
  readonly onResponseTextChange: (value: string) => void;
  readonly onReload: () => void;
  readonly onTransition: (
    requestId: string,
    action: string,
    extra?: Readonly<Record<string, unknown>>,
  ) => void;
}

export function RequestDetailCard({
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  participantNames,
  activeDetail,
  loadingDetail,
  actionError,
  actionNotice,
  busyAction,
  changed,
  missing,
  transitionNote,
  responseText,
  onTransitionNoteChange,
  onResponseTextChange,
  onReload,
  onTransition,
}: RequestDetailCardProps): React.JSX.Element {
  const [seconds, setSeconds] = React.useState("300");
  const req = activeDetail?.request ?? null;
  const isRequester =
    req !== null && req.requesterParticipantId === viewerParticipantId;
  const isAssignee =
    req !== null &&
    req.assigneeParticipantId !== null &&
    req.assigneeParticipantId === viewerParticipantId;
  const reqTerminal = req !== null && isRequestTerminal(req.status);
  const poolBadge = req !== null ? formatPoolBadgeLabel(req) : null;

  return (
    <section
      aria-label="Selected request details"
      className="space-y-4 lg:col-span-7"
    >
      <Card>
        <CardHeader>
          <CardTitle>
            {req !== null ? req.title : "Request details"}{" "}
            {req ? (
              <Button
                variant="secondary"
                size="sm"
                render={
                  <Link
                    href={`/w/${workspaceSlug}/governance?scope=request&requestId=${req.id}`}
                  />
                }
              >
                Policy
              </Button>
            ) : null}
          </CardTitle>
          {req !== null ? (
            <CardDescription>
              Status: {req.status} · Requester:{" "}
              {participantNames.get(req.requesterParticipantId) ??
                req.requesterParticipantId}{" "}
              · Assignee: {formatAssigneeLabel(req, participantNames)}
            </CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          {actionError !== null ? (
            <Alert tone="danger">
              <AlertDescription>
                {actionError}{" "}
                {missing ? (
                  <Link
                    className="underline"
                    href={`/w/${workspaceSlug}/agents?participantId=${viewerParticipantId}`}
                  >
                    Edit my profile
                  </Link>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {actionNotice !== null ? (
            <Alert tone="success">
              <AlertDescription>{actionNotice}</AlertDescription>
            </Alert>
          ) : null}

          {loadingDetail && activeDetail === null ? (
            <p className="text-sm text-ink-muted">Loading request...</p>
          ) : req === null || activeDetail === null ? (
            <p className="text-sm text-ink-muted">
              Select a request to inspect its timeline and perform transitions.
            </p>
          ) : (
            <div className="space-y-4" data-testid="request-detail">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={requestStatusTone(req.status)}
                  data-testid="request-detail-status"
                >
                  {req.status}
                </Badge>
                <Badge tone="neutral">
                  {req.requiresReview ? "Review required" : "Direct completion"}
                </Badge>
                {req.awaiting !== null ? (
                  <Badge tone="warning">Awaiting {req.awaiting}</Badge>
                ) : null}
                {req.overdue ? <Badge tone="danger">Overdue</Badge> : null}
                {poolBadge !== null ? (
                  <Badge tone="neutral" data-testid="request-pool-badge">
                    {poolBadge}
                  </Badge>
                ) : null}
              </div>

              {req.claimable && req.requiredCapabilities.length > 0 ? (
                <p className="text-xs text-ink-muted">
                  Required capabilities: {req.requiredCapabilities.join(", ")}
                </p>
              ) : null}

              <p className="whitespace-pre-wrap rounded-lg border border-edge bg-surface-subtle p-3 text-sm text-ink">
                {req.body}
              </p>

              {req.status === "expired" ? (
                <Alert tone="danger">This request expired.</Alert>
              ) : null}
              {req.claimable && changed ? (
                <Alert tone="danger">
                  This claim changed. Reload the request before you continue.{" "}
                  <Button onClick={onReload}>Reload</Button>
                </Alert>
              ) : null}

              {req.claimable &&
              !reqTerminal &&
              ((req.status === "requested" && !isRequester) || isAssignee) ? (
                <div className="space-y-2">
                  <Choice
                    label="Lease length (seconds)"
                    value={seconds}
                    options={["60", "300", "900", "1800", "3600"]}
                    onChange={setSeconds}
                  />
                  {req.status === "requested" ? (
                    <Button
                      disabled={busyAction || changed}
                      onClick={() =>
                        onTransition(req.id, "claim", {
                          leaseSeconds: Number(seconds),
                        })
                      }
                    >
                      Claim
                    </Button>
                  ) : null}
                  {isAssignee && req.lease ? (
                    <>
                      <p>
                        Lease token {req.lease.token} ·{" "}
                        {req.lease.expiresAt
                          ? `${formatUtcDateTime(req.lease.expiresAt)} UTC`
                          : "Paused"}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          disabled={
                            busyAction || changed || !req.lease.expiresAt
                          }
                          onClick={() =>
                            onTransition(req.id, "renew_lease", {
                              leaseSeconds: Number(seconds),
                            })
                          }
                        >
                          Extend lease
                        </Button>
                        <ConfirmAction
                          label="Release claim"
                          disabled={busyAction || changed}
                          onConfirm={() =>
                            onTransition(
                              req.id,
                              "release",
                              transitionNote.trim()
                                ? { reason: transitionNote.trim() }
                                : {},
                            )
                          }
                        />
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              {!reqTerminal &&
              (!req.claimable ||
                isRequester ||
                isAssignee ||
                canManageWorkspace) ? (
                <RequestTransitionsPanel
                  req={req}
                  isRequester={isRequester}
                  isAssignee={isAssignee}
                  canManageWorkspace={canManageWorkspace}
                  busyAction={busyAction}
                  changed={changed}
                  transitionNote={transitionNote}
                  responseText={responseText}
                  onTransitionNoteChange={onTransitionNoteChange}
                  onResponseTextChange={onResponseTextChange}
                  onTransition={onTransition}
                />
              ) : null}

              <RequestTimeline
                responses={activeDetail.responses}
                transitions={activeDetail.transitions}
              />
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
