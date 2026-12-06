import type {
  SendMessageInputDto,
  WorkspaceShellInputDto,
} from "@nech/contracts";
import {
  submitShellMessage,
  type SubmitShellMessageOutcome,
} from "../src/lib/api-client";
import {
  composeShellMessage,
  loadWorkspaceShell,
  type ComposeMessageResult,
  type WorkspaceShellLoadOutcome,
  type WorkspaceShellView,
} from "../src/lib/workspace-shell";

type AssertAssignable<T, U extends T> = [T, U];

export type LoadWorkspaceShellWitness = AssertAssignable<
  (
    workspaceSlug: string,
    query?: WorkspaceShellInputDto,
  ) => Promise<WorkspaceShellLoadOutcome>,
  typeof loadWorkspaceShell
>;

export type ComposeShellMessageWitness = AssertAssignable<
  (
    view: WorkspaceShellView,
    text: string,
    idempotencyKey: string,
  ) => ComposeMessageResult,
  typeof composeShellMessage
>;

export type SubmitShellMessageWitness = AssertAssignable<
  (
    workspaceSlug: string,
    input: SendMessageInputDto,
    options?: { readonly signal?: AbortSignal | undefined },
  ) => Promise<SubmitShellMessageOutcome>,
  typeof submitShellMessage
>;

export async function composedWebShellRoundTrip(
  workspaceSlug: string,
  text: string,
  idempotencyKey: string,
): Promise<
  SubmitShellMessageOutcome | WorkspaceShellLoadOutcome | ComposeMessageResult
> {
  const loaded = await loadWorkspaceShell(workspaceSlug);
  if (loaded.kind !== "ok") return loaded;
  const composed = composeShellMessage(loaded.view, text, idempotencyKey);
  if (!composed.ok) return composed;
  return submitShellMessage(workspaceSlug, composed.input);
}
