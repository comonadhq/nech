import { notFound, redirect } from "next/navigation";
import { findWorkHrefOfChat } from "../../../../../lib/old-work-addresses";
import { WorkspaceShellClient } from "../../../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../../../components/workspace-unavailable";
import { getOversightConversation } from "../../../../../lib/api-client";
import { resolveOversightRedirect } from "../../../../../lib/oversight-model";
import { UUID_PATTERN, workspaceTarget } from "../../../../../lib/return-url";
import {
  loadWorkspaceChrome,
  loadWorkspaceShell,
} from "../../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface DirectMessagePageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
  }>;
}

export default async function WorkspaceDirectMessagePage({
  params,
  searchParams,
}: DirectMessagePageProps) {
  const { workspaceSlug, conversationId } = await params;

  if (!UUID_PATTERN.test(conversationId)) {
    notFound();
  }

  const normalizedId = conversationId.toLowerCase();
  const outcome = await loadWorkspaceShell(
    workspaceSlug,
    { conversationId: normalizedId, messageLimit: 50, includeUnread: true },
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
      if ((await searchParams).view === "tasks")
        redirect(findWorkHrefOfChat(workspaceSlug, normalizedId));
      return (
        <WorkspaceShellClient
          key={normalizedId}
          initialView={outcome.view}
          routeKind="dm"
        />
      );
    }
    case "unauthenticated": {
      const nextTarget = workspaceTarget(
        `/w/${workspaceSlug}/dm/${normalizedId}`,
        await searchParams,
      );
      redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
    }
    case "not_found": {
      const chrome = await loadWorkspaceChrome(workspaceSlug);
      if (chrome.kind === "ok") {
        const oversight = await getOversightConversation(
          chrome.accessToken,
          chrome.view.workspace.id,
          normalizedId,
        );
        if (oversight.ok) {
          const decision = resolveOversightRedirect(
            {
              routeKind: "dm",
              workspaceSlug,
              conversationId: normalizedId,
            },
            oversight.data.conversation,
          );
          if (decision.redirect) {
            redirect(workspaceTarget(decision.target, await searchParams));
          }
        }
      }
      notFound();
    }
    case "unavailable":
      return <WorkspaceUnavailable message={outcome.message} />;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
