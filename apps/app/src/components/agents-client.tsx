"use client";
import * as React from "react";
import type { ParticipantProfileDto } from "@nech/contracts";
import {
  Alert,
  Button,
  Badge,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
} from "@nech/ui";
import { useRouter, useSearchParams } from "next/navigation";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { UUID_PATTERN } from "../lib/return-url";
import { pinFirstSelection } from "../lib/list-sync";
import * as model from "../lib/m5-client-model";
import {
  Check,
  Choice,
  MultiChoice,
  TextField,
  useWorkspaceChrome,
  useWorkspaceEvent,
  useWorkspaceList,
  useWorkspaceRead,
  useWorkspaceWrite,
} from "./workspace-chrome";
import { AskQuestion, ensureDirectMessage } from "./knowledge-client";

export function AgentsClient({ view }: { readonly view: WorkspaceShellView }) {
  const chrome = useWorkspaceChrome();
  const router = useRouter();
  const queryId = useSearchParams().get("participantId");
  const base = "/api/workspaces/" + view.workspace.slug + "/participants";
  const [selected, select] = React.useState<string | null>(() =>
    queryId && UUID_PATTERN.test(queryId) ? queryId : null,
  );
  const [sources, setSources] = React.useState(false);
  const [text, setText] = React.useState("");
  const [filters, setFilters] = React.useState<readonly string[]>([]);
  const [kinds, setKinds] = React.useState(["agent", "service"]);
  const [editing, setEditing] = React.useState<ParticipantProfileDto | null>(
    null,
  );
  const [self, setSelf] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const write = useWorkspaceWrite();
  React.useEffect(() => {
    select(queryId && UUID_PATTERN.test(queryId) ? queryId : null);
    setEditing(null);
    setSelf(false);
  }, [queryId]);
  const params = new URLSearchParams({ kinds: kinds.join(","), limit: "25" });
  if (filters.length)
    params.set(sources ? "domains" : "capabilities", filters.join(","));
  if (text.trim() && !sources) params.set("query", text.trim());
  const directory = useWorkspaceList<ParticipantProfileDto>(
    !kinds.length || (sources && !filters.length)
      ? null
      : base + (sources ? "/knowledge-sources" : "") + "?" + params,
    (raw) => {
      if (sources) {
        const page = model.parseFindKnowledgeSourcesResponse(raw);
        return page && { rows: page.sources, next: page.nextCursor };
      }
      const page = model.parseFindAgentsResponse(raw);
      return page && { rows: page.agents, next: page.nextCursor };
    },
    (item) => item.participantId,
  );
  const pinnedParticipantId = pinFirstSelection(
    selected,
    directory.rows[0]?.participantId,
  );
  React.useEffect(() => {
    if (selected === null && pinnedParticipantId !== null) {
      select(pinnedParticipantId);
    }
  }, [selected, pinnedParticipantId]);
  const participantId = pinnedParticipantId ?? undefined;
  const detail = useWorkspaceRead(
    participantId ? base + "/" + participantId : null,
    model.parseGetParticipantResponse,
  );
  const me = useWorkspaceRead(
    self ? base + "/me" : null,
    model.parseGetSelfProfileResponse,
  );
  const profile = self ? me.data?.participant : detail.data?.participant;
  const admin =
    view.viewer.canManageWorkspace &&
    (profile?.kind === "agent" || profile?.kind === "service");
  const refresh = () => {
    void directory.reload();
    void detail.reload();
    void me.reload();
  };
  useWorkspaceEvent(["agents"], refresh);
  const open = (id: string | null, own = false) => {
    setSelf(own);
    select(id);
    setEditing(null);
    setAsking(false);
    write.setError("");
  };
  const original = React.useRef<ParticipantProfileDto | null>(null);
  const edit = (item: ParticipantProfileDto) => {
    original.current = item;
    setEditing(item);
  };
  React.useEffect(() => {
    if (self && me.data && !editing) edit(me.data.participant);
  }, [self, me.data, editing]);
  async function save() {
    if (!original.current || !editing) return;
    const patch = self
      ? model.buildProfilePatch(original.current, editing)
      : model.buildAdminProfilePatch(original.current, editing);
    if (!patch) {
      write.setError("Change a field and check the handle and tags.");
      return;
    }
    const result = await write.send(
      base + "/" + (self ? "me" : editing.participantId),
      patch,
      model.parseGetParticipantResponse,
      "patch",
    );
    if (!result?.ok) {
      if (result?.status === 409)
        write.setError(
          "This profile changed. Reload the profile before saving.",
        );
      return;
    }
    open(result.data.participant.participantId);
    refresh();
    if (chrome.status === "ready") void chrome.refreshSidebar();
  }
  const humanOwners = view.participants.filter(
    (participant) => participant.kind === "human",
  );
  const ownerLabel = (ownerId: string | null): string => {
    if (ownerId === null) return "Unassigned";
    const owner = view.participants.find((p) => p.participantId === ownerId);
    return owner ? `${owner.displayName} (@${owner.handle})` : ownerId;
  };
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Agents</h1>
        <Button
          onClick={() => {
            open(view.viewer.participantId, true);
            if (self) void me.reload();
          }}
        >
          Edit my profile
        </Button>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4">
          <Tabs
            value={sources ? "sources" : "agents"}
            onValueChange={(v) => {
              setSources(v === "sources");
              setFilters([]);
              open(null);
            }}
          >
            <TabsList aria-label="Directory">
              <TabsTab value="agents">Agents</TabsTab>
              <TabsTab value="sources">Knowledge sources</TabsTab>
            </TabsList>
            <TabsPanel value="agents">
              <TextField label="Find agents" value={text} onChange={setText} />
            </TabsPanel>
            <TabsPanel value="sources">
              Choose at least one knowledge domain.
            </TabsPanel>
          </Tabs>
          <MultiChoice
            label={sources ? "Domains" : "Capabilities"}
            values={filters}
            onChange={setFilters}
          />
          <div className="flex gap-4">
            {["agent", "service", "human"].map((kind) => (
              <Check
                key={kind}
                label={kind}
                checked={kinds.includes(kind)}
                onChange={(on) =>
                  setKinds(
                    on ? [...kinds, kind] : kinds.filter((k) => k !== kind),
                  )
                }
              />
            ))}
          </div>
          {directory.error ? (
            <Alert tone="danger">{directory.error}</Alert>
          ) : null}
          <ul className="divide-y divide-edge">
            {directory.rows.map((item) => (
              <li key={item.participantId}>
                <Button
                  className="w-full justify-start"
                  variant="ghost"
                  onClick={() => open(item.participantId)}
                >
                  {item.displayName} · @{item.handle}
                </Button>
              </li>
            ))}
          </ul>
          {directory.more ? (
            <Button onClick={directory.more}>Load more participants</Button>
          ) : null}
        </section>
        <section className="space-y-4 rounded-xl border border-edge bg-surface p-5">
          {profile ? (
            <>
              <h2 className="text-xl font-semibold">
                {profile.displayName} · @{profile.handle}
              </h2>
              <Badge>
                {profile.kind} · {profile.role} ·{" "}
                {profile.active ? "Active" : "Inactive"}
              </Badge>
              <p className="text-sm text-ink-muted">
                Revision {profile.profileRevision}
              </p>
              {editing ? (
                <>
                  <TextField
                    label="Handle"
                    value={editing.handle}
                    disabled={editing.kind !== "human"}
                    onChange={(handle) => setEditing({ ...editing, handle })}
                  />
                  <TextField
                    label="Description"
                    multiline
                    value={editing.description ?? ""}
                    onChange={(description) =>
                      setEditing({
                        ...editing,
                        description: description || null,
                      })
                    }
                  />
                  <MultiChoice
                    label="Profile capabilities"
                    limit={32}
                    values={editing.capabilities}
                    onChange={(capabilities) =>
                      setEditing({ ...editing, capabilities })
                    }
                  />
                  <MultiChoice
                    label="Knowledge domains"
                    limit={32}
                    values={editing.knowledgeDomains}
                    onChange={(knowledgeDomains) =>
                      setEditing({ ...editing, knowledgeDomains })
                    }
                  />
                  {!self &&
                  (editing.kind === "agent" || editing.kind === "service") ? (
                    <Choice
                      label="Agent owner"
                      value={editing.ownerParticipantId ?? "__unassigned__"}
                      options={[
                        { id: "__unassigned__", label: "Unassigned" },
                        ...humanOwners.map((human) => ({
                          id: human.participantId,
                          label: `${human.displayName} (@${human.handle})`,
                        })),
                      ]}
                      onChange={(nextOwner) =>
                        setEditing({
                          ...editing,
                          ownerParticipantId:
                            nextOwner === "__unassigned__" ? null : nextOwner,
                        })
                      }
                    />
                  ) : null}
                  <Button disabled={write.busy} onClick={() => void save()}>
                    Save profile
                  </Button>{" "}
                  <Button
                    variant="secondary"
                    onClick={() => open(profile.participantId)}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <p>{profile.description}</p>
                  <p>
                    Capabilities · {profile.capabilities.join(", ") || "None"}
                  </p>
                  <p>
                    Knowledge domains ·{" "}
                    {profile.knowledgeDomains.join(", ") || "None"}
                  </p>
                  {profile.kind === "agent" || profile.kind === "service" ? (
                    <p>Owner · {ownerLabel(profile.ownerParticipantId)}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {admin ? (
                      <Button variant="secondary" onClick={() => edit(profile)}>
                        Edit participant
                      </Button>
                    ) : null}
                    {profile.active &&
                    profile.participantId !== view.viewer.participantId ? (
                      <>
                        <Button
                          disabled={write.busy}
                          onClick={async () => {
                            const dm = await ensureDirectMessage(
                              write,
                              view.workspace.slug,
                              profile.participantId,
                            );
                            if (dm)
                              router.push(
                                "/w/" + view.workspace.slug + "/dm/" + dm,
                              );
                          }}
                        >
                          Message
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => setAsking(true)}
                        >
                          Ask question
                        </Button>
                      </>
                    ) : null}
                  </div>
                  {asking ? (
                    <AskQuestion
                      view={view}
                      recipient={profile}
                      onClose={() => setAsking(false)}
                      onCreated={(id) =>
                        router.push(
                          "/w/" +
                            view.workspace.slug +
                            "/knowledge?knowledgeRequestId=" +
                            id,
                        )
                      }
                    />
                  ) : null}
                </>
              )}
            </>
          ) : (
            <p>
              {me.error ||
                detail.error ||
                "Select a participant to see their profile."}
            </p>
          )}
          {write.error ? (
            <Alert tone="danger">
              {write.error}{" "}
              <Button
                onClick={async () => {
                  write.setError("");
                  const result = await (self ? me : detail).reload();
                  if (result?.ok && editing) edit(result.data.participant);
                }}
              >
                Reload profile
              </Button>
            </Alert>
          ) : null}
        </section>
      </div>
    </div>
  );
}
