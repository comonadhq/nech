import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { WorkspaceShellClient } from "../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../components/workspace-unavailable";
import {
  activeWorkspaceCookieNameForOrigin,
  parseActiveWorkspaceCookie,
  resolveLastConversationPath,
} from "../../../lib/active-workspace";
import { getCanonicalWebOrigin } from "../../../lib/origin";
import {
  CHANNEL_SLUG_PATTERN,
  sanitizeReturnUrl,
} from "../../../lib/return-url";
import { readFirst } from "../../../lib/shared";
import {
  loadWorkspaceChrome,
  loadWorkspaceShell,
} from "../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface WorkspacePageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<{
    readonly channel?: string | readonly string[] | undefined;
  }>;
}

export default async function WorkspacePage({
  params,
  searchParams,
}: WorkspacePageProps) {
  const { workspaceSlug } = await params;
  const queryParams = await searchParams;
  const rawChannel = readFirst(queryParams.channel)?.trim();
  const validChannelSlug =
    rawChannel !== undefined && CHANNEL_SLUG_PATTERN.test(rawChannel)
      ? rawChannel
      : undefined;

  const outcome =
    validChannelSlug === undefined
      ? await loadWorkspaceChrome(workspaceSlug)
      : await loadWorkspaceShell(
          workspaceSlug,
          { channelSlug: validChannelSlug },
          { allowFallback: true },
        );
  switch (outcome.kind) {
    case "ok": {
      if (validChannelSlug === undefined) {
        const cookieStore = await cookies();
        const cookieName = activeWorkspaceCookieNameForOrigin(
          getCanonicalWebOrigin(),
        );
        const cookieEntries = parseActiveWorkspaceCookie(
          cookieStore.get(cookieName)?.value,
        );
        const savedPath = resolveLastConversationPath({
          workspaceSlug,
          workspaceId: outcome.view.workspace.id,
          channels: outcome.view.channels,
          directMessages: outcome.view.directMessages,
          cookieEntries,
        });
        if (savedPath !== null) {
          redirect(savedPath);
        }
      }
      if (outcome.view.activeChannel !== null) {
        redirect(
          sanitizeReturnUrl(
            `/w/${workspaceSlug}/channels/${outcome.view.activeChannel.slug}`,
          ),
        );
      }
      return (
        <WorkspaceShellClient initialView={outcome.view} routeKind="empty" />
      );
    }
    case "unauthenticated": {
      const nextTarget = sanitizeReturnUrl(
        `/w/${workspaceSlug}${validChannelSlug !== undefined ? `?channel=${encodeURIComponent(validChannelSlug)}` : ""}`,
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
