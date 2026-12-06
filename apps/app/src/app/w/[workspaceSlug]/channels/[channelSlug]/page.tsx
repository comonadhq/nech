import { notFound, redirect } from "next/navigation";
import { WorkspaceShellClient } from "../../../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../../../components/workspace-unavailable";
import {
  CHANNEL_SLUG_PATTERN,
  sanitizeReturnUrl,
} from "../../../../../lib/return-url";
import { loadWorkspaceShell } from "../../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface ChannelPageProps {
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly channelSlug: string;
  }>;
}

export default async function WorkspaceChannelPage({
  params,
}: ChannelPageProps) {
  const { workspaceSlug, channelSlug } = await params;

  if (!CHANNEL_SLUG_PATTERN.test(channelSlug)) {
    notFound();
  }

  const outcome = await loadWorkspaceShell(
    workspaceSlug,
    { channelSlug },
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
      return (
        <WorkspaceShellClient initialView={outcome.view} routeKind="channel" />
      );
    }
    case "unauthenticated": {
      const nextTarget = sanitizeReturnUrl(
        `/w/${workspaceSlug}/channels/${channelSlug}`,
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
