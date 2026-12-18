"use client";
import * as React from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Alert,
  Badge,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogBackdrop,
  DialogClose,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
} from "@nech/ui";
import type {
  MemoryRecordDto,
  GetMemoryResponseDto,
  MemoryVersionViewDto,
  ExtractMemoriesResponseDto,
} from "@nech/contracts";
import type {
  WorkspaceShellView,
  WebConversationMessage,
} from "../lib/workspace-shell-model";
import { UUID_PATTERN } from "../lib/return-url";
import * as model from "../lib/m5-client-model";
import { isAmbiguousSubmissionStatus } from "../lib/m4-client-model";
import { isMemoryKind } from "../lib/m4-client-model";
import { formatUtcDateTime } from "../lib/shared";
import { SourceEditor, SourceList, type Source } from "./knowledge-client";
import {
  Choice,
  Check,
  ConfirmAction,
  MultiChoice,
  TextField,
  useWorkspaceChrome,
  useWorkspaceRead,
  useWorkspaceList,
  useWorkspaceWrite,
  useWorkspaceEvent,
  conversationOptions,
} from "./workspace-chrome";

const statuses = [
  "proposed",
  "active",
  "disputed",
  "superseded",
  "archived",
] as const;
const kinds = [
  "fact",
  "decision",
  "instruction",
  "preference",
  "procedure",
] as const;
const scopes = ["personal", "conversation", "workspace"] as const;
type Scope = MemoryRecordDto["scope"];
type Action = model.MemoryActionBody["action"];
interface Destination {
  readonly scope: Scope;
  readonly conversationId?: string;
}
interface Head extends Pick<
  MemoryRecordDto,
  "title" | "summary" | "body" | "tags" | "knowledgeDomains"
> {
  readonly sources: readonly Source[];
  readonly sourcesEdited: boolean;
}
const empty: Head = {
  title: "",
  summary: null,
  body: null,
  tags: [],
  knowledgeDomains: [],
  sources: [],
  sourcesEdited: false,
};
function HeadFields({
  draft,
  setDraft,
  hidden = 0,
  unavailable = false,
}: {
  readonly unavailable?: boolean;
  readonly draft: Head;
  readonly setDraft: (head: Head) => void;
  readonly hidden?: number;
}) {
  return (
    <>
      <TextField
        label="Title"
        value={draft.title}
        onChange={(title) => setDraft({ ...draft, title })}
      />
      <TextField
        label="Summary"
        value={draft.summary ?? ""}
        onChange={(text) => setDraft({ ...draft, summary: text || null })}
      />
      <TextField
        label="Body"
        value={draft.body ?? ""}
        multiline
        onChange={(text) => setDraft({ ...draft, body: text || null })}
      />
      <MultiChoice
        label="Tags"
        limit={16}
        values={draft.tags}
        onChange={(tags) => setDraft({ ...draft, tags })}
      />
      <MultiChoice
        label="Knowledge domains"
        values={draft.knowledgeDomains}
        onChange={(knowledgeDomains) =>
          setDraft({ ...draft, knowledgeDomains })
        }
      />
      {unavailable ? null : hidden ? (
        <Alert tone="info">
          {hidden} sources are hidden from you. Source edits were cleared to
          preserve them. Your other edits remain.
        </Alert>
      ) : (
        <SourceEditor
          memory
          value={draft.sources}
          onChange={(sources) =>
            setDraft({ ...draft, sources, sourcesEdited: true })
          }
        />
      )}
    </>
  );
}
function CreateMemory({
  destination,
  onClose,
  onSaved,
  initial = empty,
}: {
  readonly destination: Destination;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
  readonly initial?: Head;
}) {
  const { workspaceSlug } = useWorkspaceChrome();
  const [draft, setDraft] = React.useState(initial);
  const [kind, setKind] = React.useState<MemoryRecordDto["kind"]>("fact");
  const [status, setStatus] = React.useState("active");
  const [replaces, setReplaces] = React.useState("");
  const write = useWorkspaceWrite();
  async function save() {
    const { title, body, summary, tags, knowledgeDomains, sources } = draft;
    const result = await write.send(
      "/api/workspaces/" + workspaceSlug + "/memories",
      {
        ...destination,
        kind,
        title,
        body,
        summary,
        tags,
        knowledgeDomains,
        sources,
        requestedStatus: status,
        ...(status === "proposed" && replaces
          ? { replacesMemoryId: replaces }
          : {}),
      },
      model.parseMemoryWriteResponse,
    );
    if (result?.ok) {
      onSaved(result.data.record.id);
      onClose();
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogBackdrop />
      <DialogContent className="max-h-[90vh] space-y-3 overflow-y-auto">
        <DialogTitle>Create memory</DialogTitle>
        <DialogDescription>
          Save a {destination.scope} memory.
        </DialogDescription>
        <Choice
          label="Kind"
          options={kinds}
          value={kind}
          onChange={(value) => {
            if (isMemoryKind(value)) setKind(value);
          }}
        />
        <HeadFields draft={draft} setDraft={setDraft} />
        <Choice
          label="Requested status"
          value={status}
          options={["active", "proposed"]}
          onChange={setStatus}
        />
        {status === "proposed" ? (
          <TextField
            label="Replaces memory ID"
            value={replaces}
            onChange={setReplaces}
          />
        ) : null}
        {write.error ? <Alert tone="danger">{write.error}</Alert> : null}
        <div className="flex gap-2">
          <Button
            disabled={write.busy || !draft.title.trim()}
            onClick={() => void save()}
          >
            Save memory
          </Button>
          <DialogClose>Cancel</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
function editableHead({ record, latestSources }: GetMemoryResponseDto): Head {
  const { title, body, summary, tags, knowledgeDomains } = record;
  return {
    title,
    body,
    summary,
    tags,
    knowledgeDomains,
    sources: model.extractVisibleMemorySources(latestSources),
    sourcesEdited: false,
  };
}
interface EditorProps {
  readonly detail: GetMemoryResponseDto;
  readonly target: MemoryRecordDto | null;
  readonly action: Action;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly reload: () => Promise<void>;
  readonly unavailable: boolean;
}
function MemoryEditor({
  detail,
  target,
  action,
  onClose,
  onSaved,
  reload,
  unavailable,
}: EditorProps) {
  const { record, latestSources } = detail;
  const { workspaceSlug } = useWorkspaceChrome();
  const [draft, setDraft] = React.useState(() => editableHead(detail));
  const [observed, observe] = React.useState({ record, target });
  const [conflict, setConflict] = React.useState<number | null>(null);
  const [recovering, setRecovering] = React.useState(false);
  const [resolution, setResolution] = React.useState("kept");
  const [note, setNote] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [claim, setClaim] = React.useState("");
  const [other, setOther] = React.useState("");
  const [pendingWrite, setPendingWrite] =
    React.useState<model.PendingAmbiguousMemoryWrite | null>(null);
  const write = useWorkspaceWrite();
  const expectedVersion = observed.record.currentVersion;
  const replacing = action === "confirm" && !!record.replacesMemoryId;
  const targetChanged =
    replacing && observed.target?.currentVersion !== target?.currentVersion;
  const editing =
    action === "update" || (action === "resolve" && resolution === "updated");
  const hidden = latestSources.filter((source) => source.redacted).length;
  const changed =
    conflict !== null ||
    expectedVersion !== record.currentVersion ||
    targetChanged;
  const blocked =
    write.busy ||
    recovering ||
    changed ||
    unavailable ||
    (replacing && !target);
  React.useLayoutEffect(() => {
    setDraft((previous) =>
      model.reconcileMemoryDraftSources(previous, latestSources, unavailable),
    );
  }, [unavailable, latestSources]);
  async function submitResolved(submission: model.PendingAmbiguousMemoryWrite) {
    const result = await write.send(
      "/api/workspaces/" + workspaceSlug + "/memories/" + record.id,
      submission.fields,
      model.parseMemoryWriteResponse,
      "key",
      submission.idempotencyKey,
    );
    if (result?.ok) {
      setPendingWrite(null);
      onSaved();
      return;
    }
    if (result === undefined || isAmbiguousSubmissionStatus(result.status)) {
      setPendingWrite(submission);
      return;
    }
    setPendingWrite(null);
    if (
      result.status === 409 &&
      result.failure?.code === "MEMORY_VERSION_CONFLICT"
    ) {
      const details = result.failure.details;
      if (!details || !model.memoryConflictReloadIds(record, details).length)
        return;
      setConflict(details.currentVersion);
      setRecovering(true);
      await reload();
      setRecovering(false);
      write.setError("");
    }
  }
  async function save() {
    if (blocked) return;
    const trimmedNote = note.trim();
    const trimmedClaim = claim.trim();
    const optionalNote = trimmedNote ? { note: trimmedNote } : {};
    const bound = { expectedVersion, idempotencyKey: crypto.randomUUID() };
    function build(): model.MemoryActionBody | undefined {
      switch (action) {
        case "confirm":
          return model.buildMemoryConfirmBody(
            observed.record,
            observed.target,
            bound.idempotencyKey,
            trimmedNote || undefined,
          );
        case "reject":
        case "archive":
          return { ...bound, action, ...optionalNote };
        case "dispute":
          return {
            ...bound,
            action,
            reason,
            ...(trimmedClaim ? { claim: trimmedClaim } : {}),
            ...(other ? { conflictingMemoryId: other } : {}),
          };
        case "supersede":
          return {
            ...bound,
            action,
            replacementMemoryId: other,
            ...optionalNote,
          };
        case "update":
          return model.buildMemoryEditBody(
            {
              ...bound,
              action,
              ...draft,
              ...(trimmedNote ? { changeReason: trimmedNote } : {}),
            },
            latestSources,
          );
        case "resolve":
          return resolution === "kept"
            ? { ...bound, action, resolution, ...optionalNote }
            : model.buildMemoryEditBody(
                {
                  ...bound,
                  action,
                  resolution: "updated",
                  ...draft,
                  ...optionalNote,
                },
                latestSources,
              );
      }
      const unreachable: never = action;
      return unreachable;
    }
    const body = build();
    if (!body) return;
    await submitResolved(model.resolveMemorySubmission(pendingWrite, body));
  }
  return (
    <div
      className="space-y-3 border-t border-edge pt-4"
      data-testid="memory-editor"
    >
      <h3 className="font-semibold capitalize">{action} memory</h3>
      {replacing ? (
        <p>
          Replacement target · {target?.title} · version{" "}
          {target?.currentVersion} · expectedReplacedVersion{" "}
          {observed.target?.currentVersion}
        </p>
      ) : null}
      {pendingWrite !== null && changed ? (
        <Alert tone="danger" className="space-y-2">
          <p>
            The previous save did not confirm, and this memory is now version{" "}
            {targetChanged
              ? target?.currentVersion
              : (conflict ?? record.currentVersion)}
            . Retry to verify whether your save already committed.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={write.busy || recovering || unavailable}
              variant="secondary"
              onClick={() => void submitResolved(pendingWrite)}
            >
              Retry previous save
            </Button>
            <Button
              disabled={recovering || unavailable || (replacing && !target)}
              variant="secondary"
              onClick={() => {
                observe({ record, target });
                setConflict(null);
                write.setError("");
              }}
            >
              Review and save again
            </Button>
          </div>
        </Alert>
      ) : changed ? (
        <Alert tone="danger">
          This memory changed. It is now version{" "}
          {targetChanged
            ? target?.currentVersion
            : (conflict ?? record.currentVersion)}
          . Review it, then save again.
          <Button
            disabled={recovering || unavailable || (replacing && !target)}
            variant="secondary"
            onClick={() => {
              observe({ record, target });
              setConflict(null);
              write.setError("");
            }}
          >
            Review and save again
          </Button>
        </Alert>
      ) : null}
      {unavailable ? (
        <div className="flex flex-wrap items-center gap-2">
          <p>Your draft remains available to copy.</p>
          <Button
            variant="secondary"
            disabled={recovering}
            onClick={() =>
              void (async () => {
                setRecovering(true);
                try {
                  await reload();
                } finally {
                  setRecovering(false);
                }
              })()
            }
          >
            Retry reload
          </Button>
        </div>
      ) : null}
      {action === "resolve" ? (
        <Choice
          label="Resolution"
          options={["kept", "updated"]}
          value={resolution}
          onChange={setResolution}
        />
      ) : null}
      {editing ? (
        <HeadFields
          draft={draft}
          setDraft={setDraft}
          hidden={hidden}
          unavailable={unavailable}
        />
      ) : null}
      {action === "dispute" ? (
        <>
          <TextField label="Reason" value={reason} onChange={setReason} />
          <TextField label="Claim" value={claim} onChange={setClaim} />
          <TextField
            label="Conflicting memory ID"
            value={other}
            onChange={setOther}
          />
        </>
      ) : (
        <TextField
          label={action === "update" ? "Change reason" : "Note"}
          value={note}
          onChange={setNote}
        />
      )}
      {action === "supersede" ? (
        <TextField
          label="Replacement memory ID"
          value={other}
          onChange={setOther}
        />
      ) : null}
      {write.error ? <Alert tone="danger">{write.error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {action === "archive" ? (
          <ConfirmAction
            label="Archive memory"
            disabled={blocked}
            onConfirm={() => void save()}
          />
        ) : (
          <Button
            disabled={blocked || (editing && !draft.title.trim())}
            onClick={() => void save()}
          >
            Save {action}
          </Button>
        )}
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
function MemoryDetail({
  id,
  human,
  onChange,
}: {
  readonly id: string;
  readonly human: boolean;
  readonly onChange: () => void;
}) {
  const { workspaceSlug } = useWorkspaceChrome();
  const base = "/api/workspaces/" + workspaceSlug + "/memories/";
  const detail = useWorkspaceRead(base + id, model.parseGetMemoryResponse);
  const replaceId = detail.data?.record.replacesMemoryId;
  const target = useWorkspaceRead(
    replaceId ? base + replaceId : null,
    model.parseGetMemoryResponse,
  );
  const [action, setAction] = React.useState<Action | null>(null);
  const [opened, setOpened] = React.useState<GetMemoryResponseDto | null>(null);
  const versions = useWorkspaceList<MemoryVersionViewDto>(
    base + id + "/versions?limit=10",
    (raw) => {
      const page = model.parseListMemoryVersionsResponse(raw);
      return (
        page && {
          rows: page.versions,
          next:
            page.nextBeforeVersion === null
              ? null
              : String(page.nextBeforeVersion),
        }
      );
    },
    (version) => String(version.version),
    "beforeVersion",
  );
  async function reload() {
    await Promise.all([detail.reload(), target.reload(), versions.reload()]);
  }
  useWorkspaceEvent(["memory-detail"], () => void reload(), {
    memoryId: id,
    replacementId: replaceId ?? null,
  });
  const record = detail.data?.record;
  const actions: Action[] =
    record?.status === "proposed"
      ? human
        ? ["update", "confirm", "reject"]
        : ["update"]
      : record?.status === "active"
        ? ["update", "dispute", "supersede", "archive"]
        : record?.status === "disputed"
          ? ["resolve", "supersede", "archive"]
          : [];
  const lost = !!detail.error || (!!target.error && action === "confirm");
  const current = detail.data ?? opened;
  return (
    <section
      className="min-w-0 space-y-4 rounded-xl border border-edge bg-surface p-5"
      data-testid="memory-detail"
    >
      {lost ? (
        <Alert tone="danger">
          {detail.status === 404 || target.status === 404
            ? "This memory is no longer available."
            : detail.error || target.error}
        </Alert>
      ) : null}
      {record && detail.data ? (
        <>
          <h2 className="text-xl font-semibold">{record.title}</h2>
          <div className="flex flex-wrap gap-2">
            <Badge>{record.status}</Badge>
            <Badge>Version {record.currentVersion}</Badge>
            <Badge>{record.kind}</Badge>
          </div>
          <p className="text-sm text-ink-muted">
            {record.scope} ·{" "}
            {record.scope === "personal"
              ? "Owner only"
              : record.kind === "decision" || record.kind === "instruction"
                ? record.scope === "workspace"
                  ? "Owner or admin approval"
                  : "Human member approval"
                : "Shared with members"}
          </p>
          <p>{record.summary}</p>
          <p className="whitespace-pre-wrap break-words">{record.body}</p>
          <p>{[...record.tags, ...record.knowledgeDomains].join(" · ")}</p>
          <SourceList sources={detail.data.latestSources} />
          {detail.data.openConflict ? (
            <Alert tone="warning">
              Open dispute · {detail.data.openConflict.reason}{" "}
              {detail.data.openConflict.claim}
            </Alert>
          ) : null}
          {replaceId ? (
            <p>
              Replaces {target.data?.record.title ?? replaceId} · version{" "}
              {target.data?.record.currentVersion ?? "unavailable"}
            </p>
          ) : null}
          {!action ? (
            <div className="flex flex-wrap gap-2">
              {actions.map((item) => (
                <Button
                  key={item}
                  variant="secondary"
                  size="sm"
                  disabled={item === "confirm" && !!replaceId && !target.data}
                  onClick={() => {
                    setAction(item);
                    setOpened(detail.data);
                  }}
                >
                  {item.slice(0, 1).toUpperCase() + item.slice(1)}
                </Button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {action && current ? (
        <MemoryEditor
          key={action}
          action={action}
          detail={current}
          target={target.data?.record ?? null}
          unavailable={lost || !record}
          reload={reload}
          onClose={() => {
            setAction(null);
            setOpened(null);
          }}
          onSaved={() => {
            setAction(null);
            setOpened(null);
            void reload();
            onChange();
          }}
        />
      ) : null}
      {record ? (
        <Collapsible defaultOpen={false}>
          <CollapsibleTrigger className="w-auto">
            Version history
          </CollapsibleTrigger>
          <CollapsiblePanel>
            {versions.rows.map((version) => (
              <div
                className="space-y-1 border-b border-edge py-3 text-sm"
                key={version.version}
              >
                Version {version.version} ·{" "}
                {formatUtcDateTime(version.createdAt)} UTC · {version.action} ·{" "}
                {version.title}
                <p>{version.summary}</p>
                <p>{version.body}</p>
                <SourceList sources={version.sources} />
              </div>
            ))}
            {versions.more ? (
              <Button onClick={versions.more}>Older versions</Button>
            ) : null}
            {versions.error}
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </section>
  );
}

export function MemoryPanel({
  view,
  conversationId,
}: {
  readonly view: WorkspaceShellView;
  readonly conversationId?: string;
}) {
  const params = useSearchParams();
  const routeScope =
    scopes.find((scope) => scope === params.get("scope")) ?? "personal";
  const target = params.get("memoryId");
  const [scope, setScope] = React.useState<Scope>(
    conversationId ? "conversation" : routeScope,
  );
  const [selected, select] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (conversationId) return;
    setScope(routeScope);
    select(target && UUID_PATTERN.test(target) ? target : null);
  }, [target, routeScope, conversationId]);
  const choices = conversationOptions(view);
  const [conversation, setConversation] = React.useState(
    conversationId ?? choices[0]?.id ?? "",
  );
  const [checked, setChecked] = React.useState<
    readonly MemoryRecordDto["status"][]
  >(["proposed", "active", "disputed"]);
  const [filterKinds, setKinds] = React.useState<
    readonly MemoryRecordDto["kind"][]
  >([]);
  const [tags, setTags] = React.useState<readonly string[]>([]);
  const [domains, setDomains] = React.useState<readonly string[]>([]);
  const [query, setQuery] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const destination: Destination =
    scope === "conversation"
      ? { scope, conversationId: conversation }
      : { scope };
  const filters = {
    ...destination,
    statuses: checked,
    ...(filterKinds.length ? { kinds: filterKinds } : {}),
    ...(tags.length ? { tags } : {}),
    ...(domains.length ? { knowledgeDomains: domains } : {}),
    ...(query.trim() ? { text: query.trim() } : {}),
  };
  const path =
    "/api/workspaces/" +
    view.workspace.slug +
    "/memories" +
    (query.trim() ? "/search" : "") +
    "?" +
    model.memoryFilterKey(filters) +
    "&limit=25";
  const list = useWorkspaceList<MemoryRecordDto>(
    checked.length && (scope !== "conversation" || conversation) ? path : null,
    (raw) => {
      if (query.trim()) {
        const page = model.parseMemorySearchResponse(raw);
        return (
          page && {
            rows: page.hits.map((hit) => hit.record),
            next: page.nextCursor,
          }
        );
      }
      const page = model.parseListMemoriesResponse(raw);
      return page && { rows: page.records, next: page.nextCursor };
    },
    (record) => record.id,
  );
  useWorkspaceEvent(["memory"], () => void list.reload());
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <div className="flex justify-between">
        <h1 className="text-2xl font-semibold">Memory</h1>
        <Button
          disabled={scope === "conversation" && !conversation}
          onClick={() => setCreating(true)}
        >
          Create memory
        </Button>
      </div>
      {creating ? (
        <CreateMemory
          destination={destination}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            select(id);
            void list.reload();
          }}
        />
      ) : null}
      {!conversationId ? (
        <Tabs
          value={scope}
          onValueChange={(value) => {
            if (
              value === "personal" ||
              value === "workspace" ||
              value === "conversation"
            ) {
              setScope(value);
              select(null);
            }
          }}
        >
          <TabsList aria-label="Memory scope">
            <TabsTab value="personal">Personal</TabsTab>
            <TabsTab value="conversation">Conversation</TabsTab>
            <TabsTab value="workspace">Workspace</TabsTab>
          </TabsList>
          <TabsPanel value="personal">
            <p className="text-sm text-ink-muted">
              Only you can see personal memories. Workspace owners and admins
              cannot read them. They are erased when your participant is
              revoked.
            </p>
          </TabsPanel>
          <TabsPanel value="conversation">
            <Choice
              label="Conversation"
              value={conversation}
              options={choices}
              onChange={(id) => {
                setConversation(id);
                select(null);
              }}
            />
          </TabsPanel>
          <TabsPanel value="workspace">
            Workspace members can see shared memories.
          </TabsPanel>
        </Tabs>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <TextField
          label="Search memories"
          value={query}
          onChange={(value) => {
            setQuery(value);
            select(null);
          }}
        />
        <MultiChoice
          label="Filter tags"
          limit={16}
          values={tags}
          onChange={(v) => {
            setTags(v);
            select(null);
          }}
        />
        <MultiChoice
          label="Filter knowledge domains"
          values={domains}
          onChange={(v) => {
            setDomains(v);
            select(null);
          }}
        />
      </div>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-semibold">Status</legend>
        {statuses.map((status) => (
          <Check
            key={status}
            label={status}
            checked={checked.includes(status)}
            onChange={(on) => {
              select(null);
              setChecked(
                on ? [...checked, status] : checked.filter((s) => s !== status),
              );
            }}
          />
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-semibold">Kinds</legend>
        {kinds.map((kind) => (
          <Check
            key={kind}
            label={kind}
            checked={filterKinds.includes(kind)}
            onChange={(on) => {
              select(null);
              setKinds(
                on
                  ? [...filterKinds, kind]
                  : filterKinds.filter((k) => k !== kind),
              );
            }}
          />
        ))}
      </fieldset>
      <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
        <div className="space-y-2">
          {list.error ? <Alert tone="danger">{list.error}</Alert> : null}
          {!checked.length ? (
            <p>Select at least one status.</p>
          ) : !list.loading && !list.rows.length ? (
            <p>No matching memories.</p>
          ) : null}
          {list.rows.map((item) => (
            <Button
              data-testid="memory-row"
              key={item.id}
              className="h-auto w-full justify-start whitespace-normal text-left"
              variant={item.id === selected ? "secondary" : "ghost"}
              onClick={() => select(item.id)}
            >
              {item.title} · {item.status} · v{item.currentVersion}
            </Button>
          ))}
          {list.more ? (
            <Button disabled={list.loading} onClick={list.more}>
              Load more memories
            </Button>
          ) : null}
        </div>
        {selected ? (
          <MemoryDetail
            key={selected}
            id={selected}
            human={view.viewer.kind === "human"}
            onChange={() => void list.reload()}
          />
        ) : null}
      </div>
    </div>
  );
}

export function ThreadMemoryActions({
  conversationId,
  messages,
}: {
  readonly conversationId: string;
  readonly messages: readonly WebConversationMessage[];
}) {
  const { workspaceSlug } = useWorkspaceChrome();
  const live = messages.filter((message) => message.status === "live");
  const [dialog, setDialog] = React.useState<"extract" | "save" | null>(null);
  const [selected, setSelected] = React.useState<readonly string[]>([]);
  const [scope, setScope] = React.useState("conversation");
  const [receipt, setReceipt] =
    React.useState<ExtractMemoriesResponseDto | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const write = useWorkspaceWrite();
  const root = live[0];
  if (!root) return null;
  const text = (item: typeof root) =>
    item.blocks
      .map((b) => (b.type === "text" ? b.text : ""))
      .join(" ")
      .trim();
  async function extract() {
    const result = await write.send(
      "/api/workspaces/" + workspaceSlug + "/memories/extract",
      { conversationId, scope, messageIds: selected },
      model.parseExtractMemoriesResponse,
    );
    if (result?.ok) setReceipt(result.data);
  }
  return (
    <div className="my-3 flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setSelected(live.slice(0, 50).map((m) => m.id));
          setReceipt(null);
          setDialog("extract");
        }}
      >
        Extract memories
      </Button>
      <Button size="sm" variant="secondary" onClick={() => setDialog("save")}>
        Save as memory
      </Button>
      {saved ? (
        <Link
          className="underline"
          href={
            "/w/" +
            workspaceSlug +
            "/memory?scope=conversation&memoryId=" +
            saved
          }
        >
          Open saved memory
        </Link>
      ) : null}
      {dialog === "save" ? (
        <CreateMemory
          destination={{ scope: "conversation", conversationId }}
          initial={{
            ...empty,
            title: text(root).slice(0, 200),
            body: text(root) || null,
            sources: [{ kind: "message", messageId: root.id }],
          }}
          onClose={() => setDialog(null)}
          onSaved={setSaved}
        />
      ) : null}
      {dialog === "extract" ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
        >
          <DialogBackdrop />
          <DialogContent className="max-h-[85vh] space-y-3 overflow-auto">
            <DialogTitle>Extract memories</DialogTitle>
            <DialogDescription>
              Choose up to 50 messages for AI extraction.
            </DialogDescription>
            <Choice
              label="Extraction scope"
              options={["conversation", "personal"]}
              value={scope}
              onChange={setScope}
            />
            {live.map((item) => (
              <Check
                key={item.id}
                label={
                  item.senderDisplayName + " · " + text(item).slice(0, 100)
                }
                checked={selected.includes(item.id)}
                disabled={selected.length >= 50 && !selected.includes(item.id)}
                onChange={(on) =>
                  setSelected(
                    on
                      ? [...selected, item.id]
                      : selected.filter((id) => id !== item.id),
                  )
                }
              />
            ))}
            {write.error ? <Alert tone="danger">{write.error}</Alert> : null}
            {receipt ? (
              <Alert tone="info">
                Extraction {receipt.extraction.status} ·{" "}
                {receipt.records.length} proposals{" "}
                {receipt.records.map((item) => (
                  <Link
                    key={item.id}
                    className="block underline"
                    href={
                      "/w/" +
                      workspaceSlug +
                      "/memory?scope=" +
                      item.scope +
                      "&memoryId=" +
                      item.id
                    }
                  >
                    {item.title}
                  </Link>
                ))}
              </Alert>
            ) : null}
            <Button
              disabled={!selected.length || write.busy}
              onClick={() => void extract()}
            >
              Extract selected
            </Button>{" "}
            <DialogClose>Close</DialogClose>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
