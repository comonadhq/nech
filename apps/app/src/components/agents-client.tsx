"use client";

import { Alert, Button, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useRouter } from "next/navigation";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import { UUID_PATTERN } from "../lib/return-url";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { AgentProfileCard } from "./agents/agent-profile-card";
import { AGENT_DIRECTORY_KINDS } from "./agents/agents-model";
import { useAgentsData } from "./agents/use-agents-data";
import { Check, MultiChoice, TextField } from "./workspace-chrome";

export function AgentsClient({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const router = useRouter();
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

  const data = useAgentsData({
    workspaceSlug: view.workspace.slug,
    selectedId,
    onSelect: handleSelect,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Agents</h1>
        <Button onClick={() => data.openSelfProfile(view.viewer.participantId)}>
          Edit my profile
        </Button>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4">
          <Tabs
            value={data.tab}
            onValueChange={(value) => {
              data.setTab(value === "sources" ? "sources" : "agents");
            }}
          >
            <TabsList aria-label="Directory">
              <TabsTab value="agents">Agents</TabsTab>
              <TabsTab value="sources">Knowledge sources</TabsTab>
            </TabsList>
            <TabsPanel value="agents">
              <TextField
                label="Find agents"
                value={data.text}
                onChange={data.setText}
              />
            </TabsPanel>
            <TabsPanel value="sources">
              Choose at least one knowledge domain.
            </TabsPanel>
          </Tabs>
          <MultiChoice
            label={data.tab === "sources" ? "Domains" : "Capabilities"}
            values={data.filters}
            onChange={data.setFilters}
          />
          <div className="flex flex-wrap gap-3 sm:gap-4">
            {AGENT_DIRECTORY_KINDS.map((kind) => (
              <Check
                key={kind}
                label={kind}
                checked={data.kinds.includes(kind)}
                onChange={(on) =>
                  data.setKinds(
                    on
                      ? [...data.kinds, kind]
                      : data.kinds.filter((item) => item !== kind),
                  )
                }
              />
            ))}
          </div>
          {data.directoryError ? (
            <Alert tone="danger">{data.directoryError}</Alert>
          ) : null}
          <ul className="divide-y divide-edge">
            {data.rows.map((item) => (
              <li key={item.participantId}>
                <Button
                  className="h-auto w-full justify-start whitespace-normal text-left"
                  variant="ghost"
                  onClick={() => data.open(item.participantId)}
                >
                  {item.displayName} · @{item.handle}
                </Button>
              </li>
            ))}
          </ul>
          {data.hasMore ? (
            <Button disabled={data.loadingMore} onClick={data.loadMore}>
              Load more participants
            </Button>
          ) : null}
        </section>
        <AgentProfileCard
          view={view}
          profile={data.profile}
          editing={data.editing}
          self={data.self}
          asking={data.asking}
          profileError={data.profileError}
          writeError={data.writeError}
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
    </div>
  );
}
