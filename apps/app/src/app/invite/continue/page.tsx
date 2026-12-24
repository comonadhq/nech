import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { InviteAcceptView } from "../../../components/invite-accept-view";
import { previewWorkspaceInvite } from "../../../lib/api-client";
import {
  computePendingInviteFingerprint,
  PENDING_INVITE_COOKIE_NAME,
} from "../../../lib/invite-cookie";
import { getAccessToken } from "../../../lib/supabase-server";

export const dynamic = "force-dynamic";

export default async function InviteContinuePage() {
  const session = await getAccessToken();
  if (!session.authenticated) {
    redirect("/login?next=%2Finvite%2Fcontinue");
  }

  const cookieStore = await cookies();
  const pendingToken =
    cookieStore.get(PENDING_INVITE_COOKIE_NAME)?.value.trim() ?? "";
  if (pendingToken === "") {
    return <InviteAcceptView state={{ kind: "unavailable" }} />;
  }

  const previewed = await previewWorkspaceInvite(
    session.accessToken,
    pendingToken,
  );
  if (!previewed.ok) {
    return <InviteAcceptView state={{ kind: "unavailable" }} />;
  }

  return (
    <InviteAcceptView
      state={{
        kind: "ready",
        preview: previewed.data,
        pendingFingerprint: computePendingInviteFingerprint(pendingToken),
      }}
    />
  );
}
