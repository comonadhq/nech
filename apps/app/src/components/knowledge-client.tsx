"use client";
import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  Alert,
  Button,
  Badge,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  Combobox,
  ComboboxInput,
  ComboboxList,
  ComboboxContent,
  ComboboxItem,
} from "@nech/ui";
import type {
  ParticipantProfileDto,
  CreateMemoryInputDto,
  MemorySourceViewDto,
  GetKnowledgeRequestResponseDto,
} from "@nech/contracts";
import { isRecord, formatUtcDateTime } from "../lib/shared";
import { UUID_PATTERN } from "../lib/return-url";
import { pinFirstSelection } from "../lib/list-sync";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import * as model from "../lib/m5-client-model";
import {
  Choice,
  Check,
  ConfirmAction,
  MultiChoice,
  TextField,
  useWorkspaceEvent,
  useWorkspaceWrite,
  useWorkspaceRead,
  useWorkspaceList,
  conversationOptions,
} from "./workspace-chrome";

export type Source = NonNullable<CreateMemoryInputDto["sources"]>[number];
export function SourceList({
  sources,
}: {
  readonly sources: readonly MemorySourceViewDto[];
}) {
  return (
    <ul className="space-y-1 text-sm">
      {sources.map((source) => (
        <li key={source.index} className="break-all">
          {source.redacted
            ? "Source unavailable · " + source.reason
            : source.kind === "url"
              ? source.url
              : source.kind === "message"
                ? "Message " + source.messageId
                : source.kind === "knowledge_request"
                  ? "Knowledge request " + source.knowledgeRequestId
                  : source.filename + " · v" + source.versionNumber}
        </li>
      ))}
    </ul>
  );
}
export function SourceEditor({
  value,
  onChange,
  memory = false,
}: {
  readonly value: readonly Source[];
  readonly onChange: (next: readonly Source[]) => void;
  readonly memory?: boolean;
}) {
  const [kind, setKind] = React.useState("url");
  const [text, setText] = React.useState("");
  const raw = text.trim();
  const valid =
    kind === "url"
      ? raw.startsWith("https://") && URL.canParse(raw)
      : UUID_PATTERN.test(raw);
  function add() {
    const source: Source =
      kind === "url"
        ? { kind, url: raw }
        : kind === "message"
          ? { kind, messageId: raw }
          : kind === "artefact_version"
            ? { kind, artefactVersionId: raw }
            : { kind: "knowledge_request", knowledgeRequestId: raw };
    onChange([...value, source]);
    setText("");
  }
  return (
    <fieldset className="space-y-2 rounded-md border border-edge p-3">
      <legend>Sources</legend>
      {value.map((item, index) => (
        <div className="flex flex-wrap items-center gap-2 text-sm" key={index}>
          <span className="break-all">
            {item.kind === "url"
              ? item.url
              : item.kind === "message"
                ? item.messageId
                : item.kind === "artefact_version"
                  ? item.artefactVersionId
                  : item.knowledgeRequestId}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            Remove source {index + 1}
          </Button>
          {index > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                onChange([
                  ...value.slice(0, index - 1),
                  item,
                  ...value.slice(index - 1, index),
                  ...value.slice(index + 1),
                ])
              }
            >
              Move up
            </Button>
          ) : null}
        </div>
      ))}
      <Choice
        label="Source type"
        value={kind}
        onChange={setKind}
        options={[
          "url",
          "message",
          "artefact_version",
          ...(memory ? ["knowledge_request"] : []),
        ]}
      />
      <TextField
        label={kind === "url" ? "Source URL" : "Source ID"}
        value={text}
        onChange={setText}
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={!valid || value.length >= 20}
        onClick={add}
      >
        Add source
      </Button>
    </fieldset>
  );
}
export async function ensureDirectMessage(
  write: ReturnType<typeof useWorkspaceWrite>,
  slug: string,
  id: string,
) {
  const result = await write.send(
    "/api/workspaces/" + slug + "/direct-messages",
    { participantIds: [id] },
    (raw) =>
      isRecord(raw) &&
      typeof raw.conversationId === "string" &&
      UUID_PATTERN.test(raw.conversationId)
        ? raw.conversationId
        : undefined,
    "plain",
  );
  return result?.ok ? result.data : null;
}
interface PanelProps {
  readonly view: WorkspaceShellView;
  readonly conversationId?: string;
}
interface AskProps extends PanelProps {
  readonly recipient?: ParticipantProfileDto;
  readonly onCreated: (id: string) => void;
  readonly onClose: () => void;
}
export function AskQuestion({
  view,
  recipient,
  conversationId,
  onCreated,
  onClose,
}: AskProps) {
  const choices = conversationOptions(view);
  const [conversation, setConversation] = React.useState(
    conversationId ?? choices[0]?.id ?? "",
  );
  const [participant, setParticipant] = React.useState(
    recipient?.participantId ?? "",
  );
  const [question, setQuestion] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  const [domains, setDomains] = React.useState<readonly string[]>([]);
  const [sourcesRequested, setSources] = React.useState(true);
  const [followUpAllowed, setFollowUp] = React.useState(true);
  const [persistencePreference, setPreference] = React.useState("none");
  const dmWrite = useWorkspaceWrite();
  const write = useWorkspaceWrite();
  const resolvedDm = React.useRef<{
    recipientId: string;
    conversationId: string;
  } | null>(null);
  const members =
    (conversationId ? view.activeConversation?.members : view.participants) ??
    [];
  async function submit() {
    dmWrite.setError("");
    let id: string | null = conversation;
    if (recipient) {
      if (resolvedDm.current?.recipientId === recipient.participantId) {
        id = resolvedDm.current.conversationId;
      } else {
        id = await ensureDirectMessage(
          dmWrite,
          view.workspace.slug,
          recipient.participantId,
        );
        if (id) {
          resolvedDm.current = {
            recipientId: recipient.participantId,
            conversationId: id,
          };
        }
      }
    }
    if (!id) return;
    const result = await write.send(
      "/api/workspaces/" + view.workspace.slug + "/knowledge",
      {
        conversationId: id,
        recipientParticipantId: participant,
        question,
        purpose,
        domains,
        sourcesRequested,
        followUpAllowed,
        persistencePreference,
      },
      model.parseAskKnowledgeResponse,
    );
    if (result?.ok) {
      onCreated(result.data.request.id);
      onClose();
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogBackdrop />
      <DialogContent className="max-h-[90vh] space-y-3 overflow-y-auto">
        <DialogTitle>Ask question</DialogTitle>
        <DialogDescription>
          {recipient
            ? "Ask @" + recipient.handle + " in a direct message."
            : "Send a knowledge request to a conversation member."}
        </DialogDescription>
        {!recipient && !conversationId ? (
          <Choice
            label="Ask in conversation"
            options={choices}
            value={conversation}
            onChange={setConversation}
          />
        ) : null}
        {!recipient ? (
          <Combobox<string>
            value={participant || null}
            onValueChange={(id) => setParticipant(id ?? "")}
            itemToLabel={(id) =>
              members.find((p) => p.participantId === id)?.displayName ?? id
            }
          >
            <ComboboxInput
              aria-label="Recipient"
              placeholder="Find a recipient"
            />
            <ComboboxContent>
              <ComboboxList aria-label="Recipients">
                {members
                  .filter((p) => p.participantId !== view.viewer.participantId)
                  .map((p) => (
                    <ComboboxItem
                      key={p.participantId}
                      value={p.participantId}
                      label={p.displayName}
                    >
                      {p.displayName} · @{p.handle}
                    </ComboboxItem>
                  ))}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        ) : null}
        <TextField
          label="Question"
          multiline
          value={question}
          onChange={setQuestion}
        />
        <TextField label="Purpose" value={purpose} onChange={setPurpose} />
        <MultiChoice label="Domains" values={domains} onChange={setDomains} />
        <Choice
          label="Persistence"
          value={persistencePreference}
          options={["none", "thread", "personal", "shared"]}
          onChange={setPreference}
        />
        <Check
          label="Request sources"
          checked={sourcesRequested}
          onChange={setSources}
        />
        <Check
          label="Allow follow-up"
          checked={followUpAllowed}
          onChange={setFollowUp}
        />
        {dmWrite.error || write.error ? (
          <Alert tone="danger">{dmWrite.error || write.error}</Alert>
        ) : null}
        <div className="flex gap-3">
          <Button
            disabled={
              dmWrite.busy ||
              write.busy ||
              !participant ||
              !question.trim() ||
              !purpose.trim()
            }
            onClick={() => void submit()}
          >
            Send question
          </Button>
          <DialogClose>Cancel</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
function AnswerForm({
  path,
  onSaved,
}: {
  readonly path: string;
  readonly onSaved: () => void;
}) {
  const [outcome, setOutcome] = React.useState("answered");
  const [answer, setAnswer] = React.useState("");
  const [note, setNote] = React.useState("");
  const [date, setDate] = React.useState("");
  const [sources, setSources] = React.useState<readonly Source[]>([]);
  const [uncertainties, setUncertainties] = React.useState("");
  const content = outcome === "answered" || outcome === "partial";
  const write = useWorkspaceWrite();
  async function submit() {
    const payload = content
      ? {
          action: "answer",
          outcome,
          answer,
          ...(note ? { note } : {}),
          ...(date ? { asOfAt: date } : {}),
          sources,
          uncertainties: uncertainties
            .split("\n")
            .filter((line) => line.trim()),
        }
      : { action: "answer", outcome };
    const result = await write.send(
      path,
      payload,
      model.parseAnswerKnowledgeResponse,
    );
    if (result?.ok) onSaved();
  }
  return (
    <div className="space-y-3">
      <Choice
        label="Outcome"
        value={outcome}
        options={["answered", "partial", "unknown", "restricted", "declined"]}
        onChange={(value) => {
          setOutcome(value);
          if (value !== "answered" && value !== "partial") {
            setAnswer("");
            setNote("");
            setDate("");
            setSources([]);
            setUncertainties("");
          }
        }}
      />
      {content ? (
        <>
          <TextField
            label="Answer"
            value={answer}
            multiline
            onChange={setAnswer}
          />
          <TextField label="Note" value={note} onChange={setNote} />
          <TextField
            label="As of (UTC ISO timestamp)"
            value={date}
            onChange={setDate}
          />
          <TextField
            label="Uncertainties (one per line)"
            multiline
            value={uncertainties}
            onChange={setUncertainties}
          />
          <SourceEditor value={sources} onChange={setSources} />
        </>
      ) : null}
      <Button
        disabled={write.busy || (content && !answer.trim())}
        onClick={() => void submit()}
      >
        Send answer
      </Button>
      {write.error ? <Alert tone="danger">{write.error}</Alert> : null}
    </div>
  );
}
export function KnowledgePanel({ view, conversationId }: PanelProps) {
  const target = useSearchParams().get("knowledgeRequestId");
  const [selected, select] = React.useState<string | null>(() =>
    !conversationId && target && UUID_PATTERN.test(target) ? target : null,
  );
  React.useEffect(() => {
    select(
      !conversationId && target && UUID_PATTERN.test(target) ? target : null,
    );
  }, [target, conversationId]);
  const [role, setRole] = React.useState("any");
  const [status, setStatus] = React.useState("all");
  const [conversation, setConversation] = React.useState(
    conversationId ?? "all",
  );
  const [asking, setAsking] = React.useState(false);
  const base = "/api/workspaces/" + view.workspace.slug + "/knowledge";
  const query = new URLSearchParams({ role, limit: "25" });
  if (status !== "all") query.set("status", status);
  if (conversation !== "all") query.set("conversationId", conversation);
  const list = useWorkspaceList<GetKnowledgeRequestResponseDto["request"]>(
    base + "?" + query,
    (raw) => {
      const page = model.parseListKnowledgeRequestsResponse(raw);
      return page && { rows: page.requests, next: page.nextCursor };
    },
    (r) => r.id,
  );
  const pinnedId = pinFirstSelection(selected, list.rows[0]?.id);
  React.useEffect(() => {
    if (selected === null && pinnedId !== null) {
      select(pinnedId);
    }
  }, [selected, pinnedId]);
  const id = pinnedId ?? undefined;
  const path = base + "/" + id;
  const detail = useWorkspaceRead(
    id ? path : null,
    model.parseGetKnowledgeRequestResponse,
  );
  const write = useWorkspaceWrite();
  const refresh = () => {
    void list.reload();
    void detail.reload();
  };
  useWorkspaceEvent(
    ["knowledge", "knowledge-detail"],
    (matched) => {
      void list.reload();
      if (matched.has("knowledge-detail")) void detail.reload();
    },
    { knowledgeRequestId: id ?? null },
  );
  const request = detail.data?.request;
  const response = detail.data?.response;
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex justify-between">
        <h1 className="text-2xl font-semibold">Knowledge</h1>
        <Button onClick={() => setAsking(true)}>Ask question</Button>
      </div>
      {asking ? (
        <AskQuestion
          view={view}
          {...(conversationId ? { conversationId } : {})}
          onCreated={(next) => {
            select(next);
            void list.reload();
          }}
          onClose={() => setAsking(false)}
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Choice
            label="Role"
            value={role}
            options={["requester", "recipient", "any"]}
            onChange={(value) => {
              setRole(value);
              select(null);
            }}
          />
        </div>
        <div>
          <Choice
            label="Status"
            value={status}
            options={[
              "all",
              "open",
              "responded",
              "cancelled",
              "expired",
              "terminal",
            ]}
            onChange={(value) => {
              setStatus(value);
              select(null);
            }}
          />
        </div>
        {!conversationId ? (
          <div>
            <Choice
              label="Conversation"
              value={conversation}
              options={[
                { id: "all", label: "All conversations" },
                ...conversationOptions(view),
              ]}
              onChange={(value) => {
                setConversation(value);
                select(null);
              }}
            />
          </div>
        ) : null}
      </div>
      <div className="grid gap-5 lg:grid-cols-[2fr_3fr]">
        <div className="space-y-2">
          {list.error ? <Alert tone="danger">{list.error}</Alert> : null}
          {list.rows.map((item) => (
            <Button
              key={item.id}
              variant={id === item.id ? "secondary" : "ghost"}
              className="h-auto w-full justify-start whitespace-normal text-left"
              onClick={() => select(item.id)}
            >
              {item.question} · {item.status}
            </Button>
          ))}
          {list.more ? (
            <Button onClick={list.more}>Load more questions</Button>
          ) : null}
        </div>
        <section className="space-y-3 rounded-xl border border-edge bg-surface p-5">
          {request ? (
            <>
              <h2 className="text-xl font-semibold">{request.question}</h2>
              <p>{request.purpose}</p>
              <Badge>{request.status}</Badge>
              {response ? (
                <>
                  <Badge>{response.outcome}</Badge>
                  <p className="whitespace-pre-wrap">{response.answer}</p>
                  <p>{response.note}</p>
                  {response.asOfAt ? (
                    <time>{formatUtcDateTime(response.asOfAt)} UTC</time>
                  ) : null}
                  <p>{response.uncertainties.join(" · ")}</p>
                  <SourceList sources={response.sources} />
                </>
              ) : null}
              {request.status === "open" &&
              request.recipientParticipantId === view.viewer.participantId ? (
                <AnswerForm key={request.id} path={path} onSaved={refresh} />
              ) : null}
              {request.status === "open" &&
              request.requesterParticipantId === view.viewer.participantId ? (
                <ConfirmAction
                  label="Cancel"
                  disabled={write.busy}
                  onConfirm={async () => {
                    const result = await write.send(
                      path,
                      { action: "cancel" },
                      model.parseCancelKnowledgeRequestResponse,
                      "plain",
                    );
                    if (result?.ok) refresh();
                  }}
                />
              ) : null}
              {write.error ? <Alert tone="danger">{write.error}</Alert> : null}
            </>
          ) : (
            <p>{detail.error || "Select a question to see its details."}</p>
          )}
        </section>
      </div>
    </div>
  );
}
