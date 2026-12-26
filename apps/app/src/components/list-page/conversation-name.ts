import type { AgentReportDto } from "@nech/contracts";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { chatFilesAddressOf } from "../../lib/shared-files";
import { formatDirectMessageLabel } from "../chrome/mobile-shell-model";

export function isChatOfPerson(
  { conversationId }: Pick<AgentReportDto["conversation"], "conversationId">,
  {
    channels,
    directMessages,
  }: Pick<WorkspaceShellView, "channels" | "directMessages">,
): boolean {
  return [...channels, ...directMessages].some(
    (chat) => chat.conversationId === conversationId,
  );
}

export function filesAddressFor(
  chat: Pick<AgentReportDto["conversation"], "conversationId">,
  view: Pick<WorkspaceShellView, "workspace" | "channels" | "directMessages">,
): string | null {
  return isChatOfPerson(chat, view)
    ? chatFilesAddressOf(view.workspace.slug, chat.conversationId)
    : null;
}

export function formatConversationName(
  conversation: AgentReportDto["conversation"],
  view: Pick<WorkspaceShellView, "directMessages" | "viewer">,
): string {
  if (conversation.channelSlug !== null) return `#${conversation.channelSlug}`;
  const dm = view.directMessages.find(
    (item) => item.conversationId === conversation.conversationId,
  );
  return dm === undefined
    ? "Direct message"
    : formatDirectMessageLabel(dm, view.viewer.participantId);
}
