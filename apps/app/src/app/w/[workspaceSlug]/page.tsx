import { notFound, redirect } from "next/navigation";
import { WorkspaceShellClient } from "../../../components/workspace-shell-client";
import { WorkspaceUnavailable } from "../../../components/workspace-unavailable";
import { sanitizeReturnUrl } from "../../../lib/return-url";
import { readFirst } from "../../../lib/shared";
import { loadWorkspaceShell } from "../../../lib/workspace-shell";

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
  const channelSlug = readFirst(queryParams.channel);

  const query =
    channelSlug !== undefined && channelSlug.trim() !== ""
      ? { channelSlug: channelSlug.trim() }
      : undefined;
  const outcome = await loadWorkspaceShell(workspaceSlug, query);

  switch (outcome.kind) {
    case "ok": {
      if (
        query?.channelSlug !== undefined &&
        outcome.view.activeChannel !== null &&
        outcome.view.activeChannel.slug !== query.channelSlug
      ) {
        redirect(
          sanitizeReturnUrl(
            `/w/${workspaceSlug}?channel=${encodeURIComponent(outcome.view.activeChannel.slug)}`,
          ),
        );
      }
      return <WorkspaceShellClient initialView={outcome.view} />;
    }
    case "unauthenticated": {
      const nextTarget = sanitizeReturnUrl(
        `/w/${workspaceSlug}${channelSlug !== undefined ? `?channel=${encodeURIComponent(channelSlug)}` : ""}`,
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
