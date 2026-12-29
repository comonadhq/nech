import { GovernanceClient } from "../../../../components/governance-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import {
  loadRulesPage,
  type RulesPageProps,
} from "../../../../lib/rules-page-loader";

export const dynamic = "force-dynamic";
export default async function Page(props: RulesPageProps) {
  const result = await loadRulesPage(props, "governance");
  if (result.kind === "unavailable")
    return <WorkspaceUnavailable message={result.message} />;
  return (
    <main className="h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))]">
      <GovernanceClient key={result.key} {...result.props} />
    </main>
  );
}
