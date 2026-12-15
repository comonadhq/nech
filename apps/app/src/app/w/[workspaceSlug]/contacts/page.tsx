import { forbidden, notFound, redirect } from "next/navigation";
import { ContactsClient } from "../../../../components/contacts-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import {
  listContacts,
  listInvitations,
  getConnectLimits,
} from "../../../../lib/api-client";
import { canOpenContactsView } from "../../../../lib/contacts-model";
import { sanitizeReturnUrl } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

export default async function ContactsPage({
  params,
}: {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  if (outcome.kind === "unauthenticated")
    redirect(
      "/login?next=" +
        encodeURIComponent(
          sanitizeReturnUrl("/w/" + workspaceSlug + "/contacts"),
        ),
    );
  if (outcome.kind === "not_found") notFound();
  if (outcome.kind === "unavailable")
    return <WorkspaceUnavailable message={outcome.message} />;
  const { view, accessToken } = outcome;
  if (!canOpenContactsView(view)) forbidden();
  const ctx = { accessToken, workspaceId: view.workspace.id };
  const [contacts, invitations, limits] = await Promise.all([
    listContacts(ctx),
    listInvitations(ctx),
    view.viewer.canManageWorkspace ? getConnectLimits(ctx) : null,
  ]);
  if (!contacts.ok) return <WorkspaceUnavailable message={contacts.message} />;
  if (!invitations.ok)
    return <WorkspaceUnavailable message={invitations.message} />;
  if (limits && !limits.ok)
    return <WorkspaceUnavailable message={limits.message} />;
  return (
    <ContactsClient
      view={view}
      initialContacts={contacts.data}
      initialInvitations={invitations.data}
      initialLimits={limits?.data ?? null}
    />
  );
}
