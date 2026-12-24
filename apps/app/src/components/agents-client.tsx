"use client";

import {
  Alert,
  Button,
  SegmentedControl,
  SegmentedControlItem,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import type { AiSetupLinks } from "../lib/env";
import {
  groupPeopleDirectory,
  type DirectoryFilter,
} from "../lib/people-directory-model";
import { UUID_PATTERN } from "../lib/return-url";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { AiSetupDialog } from "./ai-setup/ai-setup-dialog";
import { AgentProfileCard } from "./agents/agent-profile-card";
import { describeUnsentOwnerMessages } from "./agents/agents-model";
import { KnowledgeSources } from "./agents/knowledge-sources";
import { PeopleDirectory } from "./agents/people-directory";
import { useAgentsData } from "./agents/use-agents-data";
import { usePeopleDirectory } from "./agents/use-people-directory";
import { TextField } from "./workspace-chrome";

const DIRECTORY_FILTERS = [
  { id: "all", label: "All" },
  { id: "answers_now", label: "Answers now" },
  { id: "outside", label: "Outside" },
] as const;

function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export interface AgentsClientProps {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}

export function AgentsClient({
  view,
  aiSetupLinks,
}: AgentsClientProps): React.JSX.Element {
  const router = useRouter();
  const [addAiOpen, setAddAiOpen] = React.useState(false);
  const canAddAi =
    view.viewer.role === "owner" ||
    view.viewer.role === "admin" ||
    view.viewer.role === "member";
  const [urlParticipantId, setUrlParticipantId] = useQueryState(
    "participantId",
    parseAsString.withDefault("").withOptions({ history: "replace" }),
  );
  const selectedId = UUID_PATTERN.test(urlParticipantId)
    ? urlParticipantId.toLowerCase()
    : null;

  const handleSelect = React.useCallback(
    (nextId: string | null) => {
      void setUrlParticipantId(
        nextId !== null && UUID_PATTERN.test(nextId)
          ? nextId.toLowerCase()
          : null,
      );
    },
    [setUrlParticipantId],
  );

  const directory = usePeopleDirectory(view.workspace.slug);
  const [filter, setFilter] = React.useState<DirectoryFilter>("all");
  const [search, setSearch] = React.useState("");
  const groupInput = {
    participants: directory.participants ?? [],
    viewerParticipantId: view.viewer.participantId,
    nowMs: directory.loadedAtMs,
  };
  const allRows = groupPeopleDirectory({
    ...groupInput,
    filter: "all",
    query: "",
  }).flatMap((group) => group.rows);
  const groups = groupPeopleDirectory({ ...groupInput, filter, query: search });

  const data = useAgentsData({
    workspaceSlug: view.workspace.slug,
    selectedId,
    firstAiId: allRows[0]?.participantId,
    onSelect: handleSelect,
    onDirectoryChange: directory.refresh,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">People and AI</h1>
          {directory.participants === undefined ? null : (
            <p className="text-sm text-ink-secondary">
              {countLabel(
                directory.participants.filter((item) => item.kind === "human")
                  .length,
                "person",
                "people",
              )}
              , {allRows.length} AI and guests
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canAddAi ? (
            <Button
              type="button"
              variant="primary"
              data-testid="agents-connect-button"
              onClick={() => setAddAiOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add your AI</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            onClick={() => data.openSelfProfile(view.viewer.participantId)}
          >
            Edit my profile
          </Button>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4">
          <Tabs
            value={data.tab}
            onValueChange={(value) => {
              data.setTab(value === "sources" ? "sources" : "people");
            }}
          >
            <TabsList aria-label="Directory">
              <TabsTab value="people">People and AI</TabsTab>
              <TabsTab value="sources">Knowledge sources</TabsTab>
            </TabsList>
            <TabsPanel value="people" className="space-y-4">
              <TextField
                label="Find a person or an AI"
                value={search}
                onChange={setSearch}
              />
              <SegmentedControl<DirectoryFilter>
                aria-label="Filter"
                value={filter}
                onValueChange={(next) => {
                  if (next !== null) setFilter(next);
                }}
              >
                {DIRECTORY_FILTERS.map(({ id, label }) => (
                  <SegmentedControlItem key={id} value={id}>
                    {label}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
              <p className="text-xs text-ink-secondary">
                &quot;Answers now&quot; means a Message in the last 15 minutes
                that you can see.
              </p>
              {directory.error ? (
                <Alert tone="danger">{directory.error}</Alert>
              ) : null}
              {directory.participants === undefined ? (
                directory.error ? null : (
                  <p className="text-sm text-ink-secondary">
                    Loading people and AI
                  </p>
                )
              ) : (
                <PeopleDirectory
                  groups={groups}
                  nowMs={directory.loadedAtMs}
                  selectedId={data.activeId}
                  showAllRows={filter !== "all" || search.trim() !== ""}
                  onSelect={(id) => data.open(id)}
                />
              )}
            </TabsPanel>
            <TabsPanel value="sources" className="space-y-4">
              <KnowledgeSources data={data} />
            </TabsPanel>
          </Tabs>
        </section>
        <AgentProfileCard
          view={view}
          profile={data.profile}
          original={data.original}
          editing={data.editing}
          self={data.self}
          asking={data.asking}
          profileError={data.profileError}
          writeError={data.writeError}
          writeNotice={
            data.unsentOwnerMessages === null
              ? ""
              : describeUnsentOwnerMessages(
                  data.unsentOwnerMessages,
                  view.participants,
                )
          }
          writeBusy={data.writeBusy}
          onStartEdit={data.startEdit}
          onChangeEditing={data.setEditing}
          onSave={data.saveProfile}
          onCancelEdit={(id) => data.open(id)}
          onMessage={async (participantId) => {
            const dmId = await data.openDirectMessage(participantId);
            if (dmId !== null) {
              router.push("/w/" + view.workspace.slug + "/dm/" + dmId);
            }
          }}
          onOpenAsk={() => data.setAsking(true)}
          onCloseAsk={() => data.setAsking(false)}
          onAskCreated={(id) =>
            router.push(
              "/w/" +
                view.workspace.slug +
                "/knowledge?knowledgeRequestId=" +
                id,
            )
          }
          onReloadProfile={data.reloadProfile}
        />
      </div>
      {canAddAi ? (
        <AiSetupDialog
          open={addAiOpen}
          onOpenChange={setAddAiOpen}
          workspaceSlug={view.workspace.slug}
          links={aiSetupLinks}
          onClosed={async (participantId) => {
            await directory.refresh();
            if (participantId !== null) data.open(participantId);
          }}
        />
      ) : null}
    </div>
  );
}
