import { notFound, redirect } from "next/navigation";
import { OversightConversationClient } from "../../../../../components/oversight/oversight-conversation-client";
import { WorkspaceUnavailable } from "../../../../../components/workspace-unavailable";
import {
  getOversightConversation,
  listOversightMessages,
} from "../../../../../lib/api-client";
import { UUID_PATTERN, workspaceTarget } from "../../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface OversightConversationPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
  readonly params: Promise<{
    readonly workspaceSlug: string;
    readonly conversationId: string;
  }>;
}

export default async function WorkspaceOversightConversationPage({
  params,
  searchParams,
}: OversightConversationPageProps) {
  const { workspaceSlug, conversationId } = await params;
  if (!UUID_PATTERN.test(conversationId)) {
    notFound();
  }
  const normalizedId = conversationId.toLowerCase();

  const chrome = await loadWorkspaceChrome(workspaceSlug);
  if (chrome.kind === "unauthenticated") {
    const nextTarget = workspaceTarget(
      `/w/${workspaceSlug}/communications/${normalizedId}`,
      await searchParams,
    );
    redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
  }
  if (chrome.kind === "not_found") notFound();
  if (chrome.kind === "unavailable") {
    return <WorkspaceUnavailable message={chrome.message} />;
  }

  const [detailRes, messagesRes] = await Promise.all([
    getOversightConversation(
      chrome.accessToken,
      chrome.view.workspace.id,
      normalizedId,
    ),
    listOversightMessages(chrome.accessToken, chrome.view.workspace.id, {
      conversationId: normalizedId,
      limit: 50,
    }),
  ]);

  if (!detailRes.ok) {
    if (detailRes.status === 401) {
      const nextTarget = workspaceTarget(
        `/w/${workspaceSlug}/communications/${normalizedId}`,
        await searchParams,
      );
      redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
    }
    if (detailRes.status === 403 || detailRes.status === 404) {
      notFound();
    }
    return <WorkspaceUnavailable message={detailRes.message} />;
  }

  if (!messagesRes.ok) {
    if (messagesRes.status === 401) {
      const nextTarget = workspaceTarget(
        `/w/${workspaceSlug}/communications/${normalizedId}`,
        await searchParams,
      );
      redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
    }
    if (messagesRes.status === 403 || messagesRes.status === 404) {
      notFound();
    }
    return <WorkspaceUnavailable message={messagesRes.message} />;
  }

  return (
    <OversightConversationClient
      workspaceSlug={workspaceSlug}
      accessibleChannelSlugs={chrome.view.channels.map(
        (channel) => channel.slug,
      )}
      participants={chrome.view.participants}
      initialDetail={detailRes.data}
      initialMessages={messagesRes.data}
    />
  );
}
