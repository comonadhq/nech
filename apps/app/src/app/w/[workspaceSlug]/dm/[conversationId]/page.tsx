import { notFound, redirect } from "next/navigation";
import { WorkspaceShellClient } from "../../../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../../../components/workspace-unavailable";
import { sanitizeReturnUrl, UUID_PATTERN } from "../../../../../lib/return-url";
import { loadWorkspaceShell } from "../../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface DirectMessagePageProps {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
  }>;
}

export default async function WorkspaceDirectMessagePage({
  params,
}: DirectMessagePageProps) {
  const { workspaceSlug, conversationId } = await params;

  if (!UUID_PATTERN.test(conversationId)) {
    notFound();
  }

  const normalizedId = conversationId.toLowerCase();
  const outcome = await loadWorkspaceShell(
    workspaceSlug,
    { conversationId: normalizedId },
    { allowFallback: false },
  );

  switch (outcome.kind) {
    case "ok": {
      if (
        outcome.view.activeConversation?.kind !== "direct_message" ||
        outcome.view.activeConversation.directMessage.conversationId !==
          normalizedId
      ) {
        notFound();
      }
      return <WorkspaceShellClient initialView={outcome.view} routeKind="dm" />;
    }
    case "unauthenticated": {
      const nextTarget = sanitizeReturnUrl(
        `/w/${workspaceSlug}/dm/${normalizedId}`,
      );
      redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
    }
    case "not_found":
      notFound();
    case "unavailable":
      return <WorkspaceUnavailable message={outcome.message} />;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
