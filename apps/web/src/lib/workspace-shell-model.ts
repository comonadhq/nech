import type {
  HumanWorkspaceMembershipDto,
  SendMessageInputDto,
  WorkspaceShellResponseDto,
} from "@nech/contracts";

export interface WorkspaceShellView {
  readonly workspace: WorkspaceShellResponseDto["workspace"];
  readonly viewer: WorkspaceShellResponseDto["viewer"];
  readonly channels: WorkspaceShellResponseDto["channels"];
  readonly activeChannel: WorkspaceShellResponseDto["activeChannel"];
  readonly messages: WorkspaceShellResponseDto["messages"];
  readonly memberships: readonly HumanWorkspaceMembershipDto[];
}

export type ComposeMessageResult =
  | { readonly ok: true; readonly input: SendMessageInputDto }
  | { readonly ok: false; readonly reason: string };

export function composeShellMessage(
  view: WorkspaceShellView,
  rawText: string,
  idempotencyKey: string,
): ComposeMessageResult {
  if (!view.viewer.canSend) {
    return {
      ok: false,
      reason: "Your account has read-only access in this workspace.",
    };
  }
  if (view.activeChannel === null) {
    return {
      ok: false,
      reason: "Select a channel before sending a message.",
    };
  }
  const text = rawText.trim();
  if (text.length === 0) {
    return { ok: false, reason: "Enter a message before sending." };
  }
  if (text.length > 16000) {
    return {
      ok: false,
      reason: "Message exceeds the 16,000 character limit.",
    };
  }
  const key = idempotencyKey.trim();
  if (key.length === 0 || key.length > 256) {
    return { ok: false, reason: "Missing message idempotency key." };
  }
  return {
    ok: true,
    input: {
      conversationId: view.activeChannel.conversationId,
      idempotencyKey: key,
      blocks: [{ type: "text", text }],
    },
  };
}
