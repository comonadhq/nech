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
import { hasOnlyEndedAccess } from "../../lib/connection-access-model";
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
      readonly kind: "still_open" | "new_person" | "unknown" | "not_checked";
      readonly connections: readonly StoppedConnection[];
    };

type NotStopped = Exclude<StopOutcome, { readonly kind: "stopped" }>;

export function nameApps(connections: readonly StoppedConnection[]): string {
  const names = connections.map(({ provider }) => {
    const app = resolveAgentHarness(provider);
    return app === undefined || app.category === "custom"
      ? "a script or service of your own"
      : app.displayName;
  });
  return new Intl.ListFormat("en-GB").format(new Set(names));
}

const includes = (
  connections: readonly StoppedConnection[],
  { connectionId }: StoppedConnection,
): boolean => connections.some((known) => known.connectionId === connectionId);

function judgeAccess({
  participantId,
  asked,
  refused,
  newest,
}: {
  readonly participantId: string;
  readonly asked: readonly StoppedConnection[];
  readonly refused: readonly StoppedConnection[];
  readonly newest: readonly ConnectionSummaryDto[] | null;
}): StopOutcome {
  if (newest === null)
    return refused.length === 0
      ? { kind: "not_checked", connections: asked }
      : { kind: "unknown", connections: refused };
  const own = newest.filter((known) => known.participantId === participantId);
  const open = own.filter(({ status }) => status === "active");
  if (open.length > 0) return { kind: "still_open", connections: open };
  const missing = refused.filter((connection) => !includes(own, connection));
  return missing.length === 0
    ? { kind: "stopped" }
    : { kind: "new_person", connections: missing };
}

const readNewest = (workspaceSlug: string, signal?: AbortSignal) =>
  fetchAdminConnections(workspaceSlug, signal).catch(() => null);

async function endEach(
  workspaceSlug: string,
  connections: readonly StoppedConnection[],
): Promise<readonly StoppedConnection[]> {
  const refused: StoppedConnection[] = [];
  for (const connection of connections) {
    const { ok } = await revokeAdminConnection(
      workspaceSlug,
      connection.connectionId,
    );
    if (!ok) refused.push(connection);
  }
  return refused;
}

export async function stopConnections(
  workspaceSlug: string,
  participantId: string,
  asked: readonly StoppedConnection[],
): Promise<StopOutcome> {
  const refused = await endEach(workspaceSlug, asked);
  const outcome = judgeAccess({
    participantId,
    asked,
    refused,
    newest: await readNewest(workspaceSlug),
  });
  const others =
    outcome.kind === "still_open"
      ? outcome.connections.filter((open) => !includes(asked, open))
      : [];
  if (others.length === 0) return outcome;
  const refusedOthers = await endEach(workspaceSlug, others);
  return judgeAccess({
    participantId,
    asked: [...asked, ...others],
    refused: [...refused, ...refusedOthers],
    newest: await readNewest(workspaceSlug),
  });
}

export function describeOutcome(
  name: string,
  { kind, connections }: NotStopped,
): string {
  const apps = nameApps(connections);
  switch (kind) {
    case "still_open":
      return `Nech did not stop all of it. ${name} can still read and write here through ${apps}.`;
    case "new_person":
      return `Nech does not know if the access through ${apps} ended. ${name} can have a new person now. Then only that person or an admin can stop it.`;
    case "unknown":
      return `Nech does not know if the access through ${apps} ended. Check your connection and try again.`;
    case "not_checked":
      return `Nech ended the access through ${apps}. It does not know if ${name} has access through a different app. Check your connection and try again.`;
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function describeStop(
  name: string,
  connections: readonly StoppedConnection[],
): string {
  return `After this, ${name} cannot read or write here. This ends its access through ${nameApps(connections)}. Its messages stay. You can connect the same AI again here later. A new sign-in from its app alone does not bring it back.`;
}

interface Question {
  readonly connections: readonly StoppedConnection[];
  readonly failure: string | null;
}

export async function findQuestion(
  workspaceSlug: string,
  ai: { readonly participantId: string; readonly name: string },
  known: readonly StoppedConnection[],
  signal?: AbortSignal,
): Promise<Question | null> {
  const found = judgeAccess({
    participantId: ai.participantId,
    asked: known,
    refused: known,
    newest: await readNewest(workspaceSlug, signal),
  });
  if (found.kind === "stopped") return null;
  return {
    connections: found.connections,
    failure:
      found.kind === "new_person" ? describeOutcome(ai.name, found) : null,
  };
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
  participantId,
  workspaceSlug,
  connections,
  failure,
  onFailed,
  onFailureClosed,
  onStopped,
  onFocusLost,
  onChanged,
}: {
  readonly name: string;
  readonly participantId: string;
  readonly workspaceSlug: string;
  readonly connections: readonly ConnectionSummaryDto[];
  readonly failure: string | null;
  readonly onFailed: (reason: string) => void;
  readonly onFailureClosed: () => void;
  readonly onStopped: () => void;
  readonly onFocusLost: () => void;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const active = connections.filter(({ status }) => status === "active");
  const [asked, ask] = React.useState<readonly StoppedConnection[] | null>(
    null,
  );
  const [isReading, setIsReading] = React.useState(false);
  const [isBusy, setIsBusy] = React.useState(false);
  const reading = React.useRef<AbortController | null>(null);
  const hasStopped = React.useRef(false);
  const hasAccess = active.length > 0;
  React.useEffect(() => {
    if (hasAccess || !hasStopped.current) return;
    hasStopped.current = false;
    if (document.activeElement === document.body) onFocusLost();
  }, [hasAccess, onFocusLost]);

  const isAnswered =
    asked === null && failure !== null && hasOnlyEndedAccess(connections);
  React.useEffect(() => {
    if (isAnswered) onFailureClosed();
  }, [isAnswered, onFailureClosed]);

  React.useEffect(() => () => reading.current?.abort(), []);

  function finish() {
    hasStopped.current = true;
    ask(null);
    onStopped();
  }

  function askAgain({ connections: left, failure: reason }: Question) {
    ask(left);
    if (reason !== null) onFailed(reason);
  }

  async function open() {
    const turn = new AbortController();
    reading.current = turn;
    onFailureClosed();
    ask(active);
    setIsReading(true);
    const found = await findQuestion(
      workspaceSlug,
      { participantId, name },
      active,
      turn.signal,
    );
    if (turn.signal.aborted) return;
    setIsReading(false);
    if (found === null) finish();
    else askAgain(found);
    await onChanged();
  }

  function close() {
    reading.current?.abort();
    ask(null);
    onFailureClosed();
  }

  async function stop(wanted: readonly StoppedConnection[]) {
    if (isBusy) return;
    setIsBusy(true);
    onFailureClosed();
    const outcome = await stopConnections(workspaceSlug, participantId, wanted);
    if (outcome.kind === "stopped") finish();
    else
      askAgain({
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
            onClick={() => void open()}
          >
            Stop its access
          </CompactButton>
        </div>
      )}
      <AlertDialog
        open={asked !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen && !isBusy) close();
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent data-testid="stop-access">
          <AlertDialogTitle className="[overflow-wrap:anywhere]">
            Stop the access of {name}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {asked === null ? null : describeStop(name, asked)}
          </AlertDialogDescription>
          {failure === null ? null : (
            <Alert tone="danger" className="mt-4">
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialogClose disabled={isBusy}>Go back</AlertDialogClose>
            <StopButton
              key={isReading ? "reading" : "ready"}
              isBusy={isBusy || isReading}
              onPress={() => {
                if (asked !== null) void stop(asked);
              }}
            />
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
