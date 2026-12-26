"use client";

import {
  resolveAgentHarness,
  type ConnectionSummaryDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  CompactButton,
} from "@nech/ui";
import * as React from "react";
import { READY_AFTER_MS } from "../../lib/decision-guard";
import {
  fetchAdminConnections,
  revokeAdminConnection,
} from "../connections/connections-api";

type StoppedConnection = Pick<
  ConnectionSummaryDto,
  "connectionId" | "provider"
>;

export type StopOutcome =
  | { readonly kind: "stopped" }
  | {
      readonly kind: "still_open" | "unknown";
      readonly connections: readonly StoppedConnection[];
    };

export function nameApps(connections: readonly StoppedConnection[]): string {
  const names = connections.map(({ provider }) => {
    const app = resolveAgentHarness(provider);
    return app === undefined || app.category === "custom"
      ? "a script or service of your own"
      : app.displayName;
  });
  return new Intl.ListFormat("en-GB").format(new Set(names));
}

export async function stopConnections(
  workspaceSlug: string,
  connections: readonly StoppedConnection[],
): Promise<StopOutcome> {
  const failed: StoppedConnection[] = [];
  for (const connection of connections) {
    const { ok } = await revokeAdminConnection(
      workspaceSlug,
      connection.connectionId,
    );
    if (!ok) failed.push(connection);
  }
  if (failed.length === 0) return { kind: "stopped" };
  const newest = await fetchAdminConnections(workspaceSlug).catch(() => null);
  if (newest === null) return { kind: "unknown", connections: failed };
  const open = failed.filter(({ connectionId }) =>
    newest.some(
      (known) =>
        known.connectionId === connectionId && known.status === "active",
    ),
  );
  return open.length === 0
    ? { kind: "stopped" }
    : { kind: "still_open", connections: open };
}

export function describeOutcome(
  name: string,
  outcome: Exclude<StopOutcome, { readonly kind: "stopped" }>,
): string {
  const apps = nameApps(outcome.connections);
  return outcome.kind === "still_open"
    ? `Nech did not stop all of it. ${name} can still read and write here through ${apps}.`
    : `Nech does not know if the access through ${apps} ended. Check your connection and try again.`;
}

interface Question {
  readonly connections: readonly StoppedConnection[];
  readonly failure: string | null;
}

function StopButton({
  isBusy,
  onPress,
}: {
  readonly isBusy: boolean;
  readonly onPress: () => void;
}): React.JSX.Element {
  const [isReady, setIsReady] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setIsReady(true), READY_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Button variant="danger" disabled={isBusy || !isReady} onClick={onPress}>
      Stop access
    </Button>
  );
}

export function StopAccess({
  name,
  workspaceSlug,
  connections,
  onStopped,
  onFocusLost,
  onChanged,
}: {
  readonly name: string;
  readonly workspaceSlug: string;
  readonly connections: readonly ConnectionSummaryDto[];
  readonly onStopped: () => void;
  readonly onFocusLost: () => void;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const active = connections.filter(({ status }) => status === "active");
  const [question, ask] = React.useState<Question | null>(null);
  const [isBusy, setIsBusy] = React.useState(false);
  const hasStopped = React.useRef(false);
  const hasAccess = active.length > 0;
  React.useEffect(() => {
    if (hasAccess || !hasStopped.current) return;
    hasStopped.current = false;
    if (document.activeElement === document.body) onFocusLost();
  }, [hasAccess, onFocusLost]);

  async function stop(asked: Question) {
    if (isBusy) return;
    setIsBusy(true);
    const outcome = await stopConnections(workspaceSlug, asked.connections);
    if (outcome.kind === "stopped") {
      hasStopped.current = true;
      ask(null);
      onStopped();
    } else
      ask({
        connections: outcome.connections,
        failure: describeOutcome(name, outcome),
      });
    await onChanged();
    setIsBusy(false);
  }

  return (
    <>
      {!hasAccess ? null : (
        <div className="mt-8 border-t border-edge pt-4">
          <CompactButton
            variant="danger-line"
            size="form"
            onClick={() => ask({ connections: active, failure: null })}
          >
            Stop its access
          </CompactButton>
        </div>
      )}
      <AlertDialog
        open={question !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen && !isBusy) ask(null);
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent data-testid="stop-access">
          <AlertDialogTitle className="[overflow-wrap:anywhere]">
            Stop the access of {name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {question === null
              ? null
              : `${name} cannot read or write here any more. This ends its access through ${nameApps(question.connections)}. Its messages stay.`}
          </AlertDialogDescription>
          {question === null || question.failure === null ? null : (
            <Alert tone="danger" className="mt-4">
              <AlertDescription>{question.failure}</AlertDescription>
            </Alert>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialogClose disabled={isBusy}>Go back</AlertDialogClose>
            <StopButton
              isBusy={isBusy}
              onPress={() => {
                if (question !== null) void stop(question);
              }}
            />
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
