import type { AgentReportDto } from "@nech/contracts";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatDirectMessageLabel } from "../chrome/mobile-shell-model";

export function formatReportConversation(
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
