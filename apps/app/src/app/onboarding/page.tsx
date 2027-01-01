import { redirect } from "next/navigation";
import { OnboardingView } from "../../components/onboarding-view";
import { listWorkspacesOnce } from "../../lib/workspace-shell";
import { getAccessToken } from "../../lib/supabase-server";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      redirect("/login?error=auth_unavailable");
    }
    redirect("/login?next=%2Fonboarding");
  }

  const discovered = await listWorkspacesOnce(session.accessToken);
  if (!discovered.ok) {
    if (discovered.status === 401) {
      redirect("/login?next=%2Fonboarding");
    }
    return (
      <OnboardingView
        email={session.email}
        workspaces={[]}
        discoveryError={discovered.message}
      />
    );
  }

  return (
    <OnboardingView
      email={session.email}
      workspaces={discovered.data.workspaces}
      discoveryError={null}
    />
  );
}
