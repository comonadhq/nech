import { PORTAL_PREVIEWS } from "@nech/contracts";
import type { Metadata } from "next";
import { InviteAcceptView } from "../../../components/invite-accept-view";
import { previewWorkspaceInvite } from "../../../lib/api-client";
import { getAccessToken } from "../../../lib/supabase-server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = PORTAL_PREVIEWS.invite;

interface InviteTokenPageProps {
  readonly params: Promise<{ readonly token: string }>;
}

export default async function InviteTokenPage({
  params,
}: InviteTokenPageProps) {
  const { token } = await params;
  const trimmedToken = token.trim();
  const session = await getAccessToken();

  if (!session.authenticated) {
    return (
      <InviteAcceptView
        state={{ kind: "signed_out", rawToken: trimmedToken }}
      />
    );
  }

  if (trimmedToken === "") {
    return <InviteAcceptView state={{ kind: "unavailable" }} />;
  }

  const previewed = await previewWorkspaceInvite(
    session.accessToken,
    trimmedToken,
  );
  if (!previewed.ok) {
    return <InviteAcceptView state={{ kind: "unavailable" }} />;
  }

  return (
    <InviteAcceptView
      state={{
        kind: "ready",
        preview: previewed.data,
        rawToken: trimmedToken,
      }}
    />
  );
}
