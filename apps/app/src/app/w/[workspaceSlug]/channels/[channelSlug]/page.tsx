import { resolvePublicSnippetApiOrigin } from "../../../../../lib/env";
import { notFound, redirect } from "next/navigation";
import { findWorkHrefOfChat } from "../../../../../lib/old-work-addresses";
import { WorkspaceShellClient } from "../../../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../../../components/workspace-unavailable";
import { listOversightConversations } from "../../../../../lib/api-client";
import { resolveOversightRedirect } from "../../../../../lib/oversight-model";
import {
  CHANNEL_SLUG_PATTERN,
  workspaceTarget,
} from "../../../../../lib/return-url";
import {
  loadWorkspaceChrome,
  loadWorkspaceShell,
} from "../../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface ChannelPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly channelSlug: string;
  }>;
}

export default async function WorkspaceChannelPage({
  params,
  searchParams,
}: ChannelPageProps) {
  const { workspaceSlug, channelSlug } = await params;

  if (!CHANNEL_SLUG_PATTERN.test(channelSlug)) {
    notFound();
  }

  const outcome = await loadWorkspaceShell(
    workspaceSlug,
    { channelSlug, messageLimit: 50, includeUnread: true },
    { allowFallback: false },
  );

  switch (outcome.kind) {
    case "ok": {
      if (
        outcome.view.activeConversation?.kind !== "channel" ||
        outcome.view.activeChannel?.slug !== channelSlug
      ) {
        notFound();
      }
      const { conversationId } = outcome.view.activeChannel;
      if ((await searchParams).view === "tasks")
        redirect(findWorkHrefOfChat(workspaceSlug, conversationId));
      return (
        <WorkspaceShellClient
          key={conversationId}
          apiOrigin={resolvePublicSnippetApiOrigin()}
          initialView={outcome.view}
          routeKind="channel"
        />
      );
    }
    case "unauthenticated": {
      const nextTarget = workspaceTarget(
        `/w/${workspaceSlug}/channels/${channelSlug}`,
        await searchParams,
      );
      redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
    }
    case "not_found": {
      const chrome = await loadWorkspaceChrome(workspaceSlug);
      if (chrome.kind === "ok") {
        let cursor: string | undefined;
        for (let page = 0; page < 5; page += 1) {
          const listed = await listOversightConversations(
            chrome.accessToken,
            chrome.view.workspace.id,
            {
              includeMemberConversations: false,
              limit: 100,
              ...(cursor !== undefined ? { cursor } : {}),
            },
          );
          if (!listed.ok) break;
          for (const conv of listed.data.conversations) {
            const decision = resolveOversightRedirect(
              { routeKind: "channel", workspaceSlug, channelSlug },
              conv,
            );
            if (decision.redirect) {
              redirect(workspaceTarget(decision.target, await searchParams));
            }
          }
          if (!listed.data.hasMore || listed.data.nextCursor === null) break;
          cursor = listed.data.nextCursor;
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
