import { notFound, redirect } from "next/navigation";
import { HomeClient } from "../../../components/home/home-client";
import { WorkspaceShellClient } from "../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../components/workspace-unavailable";
import { resolveAiSetupLinks } from "../../../lib/env";
import {
  CHANNEL_SLUG_PATTERN,
  sanitizeReturnUrl,
  workspaceTarget,
} from "../../../lib/return-url";
import { readFirst } from "../../../lib/shared";
import {
  loadWorkspaceChrome,
  loadWorkspaceShell,
} from "../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface WorkspacePageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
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
      if (rawChannel === undefined) {
        return (
          <main className="h-[calc(100dvh-3rem)] md:h-[calc(100dvh-var(--shell-top))]">
            <HomeClient
              view={outcome.view}
              aiSetupLinks={resolveAiSetupLinks()}
            />
          </main>
        );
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
      const nextTarget = workspaceTarget(`/w/${workspaceSlug}`, queryParams);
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
