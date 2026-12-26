import {
  describeGrantScopes,
  nameMessageFiles,
  type CreateInvitationInputDto,
} from "@nech/contracts";
import {
  CONTACT_SCOPE_OPTIONS,
  MAX_NOTE_CODE_POINTS,
  MAX_SELECTED_ROOTS,
  MAX_TOPIC_CODE_POINTS,
  type InvitationRow,
} from "../../lib/contacts-model";
import { UUID_PATTERN } from "../../lib/return-url";
import { formatSenderName } from "../../lib/sender-person";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";

type ShareScope = (typeof CONTACT_SCOPE_OPTIONS)[number];

export const SHARE_EXPIRY_OPTIONS = [
  { id: "3600", label: "1 hour" },
  { id: "14400", label: "4 hours" },
  { id: "86400", label: "1 day" },
  { id: "259200", label: "3 days" },
  { id: "604800", label: "7 days" },
] as const;

export type ShareExpiryOption = (typeof SHARE_EXPIRY_OPTIONS)[number]["id"];

export const SHARE_MODE_LABELS = {
  existing_thread: "One Thread",
  new_thread: "A new Thread",
  channel_new: "New Threads in the channel",
  selected_threads: "Threads that you select",
  channel_all: "The full channel, with earlier messages",
} as const;

export type ShareMode = keyof typeof SHARE_MODE_LABELS;

export type ShareAccess = "read" | "reply";

const ACCESS_SCOPES = {
  read: ["messages:read", "artefacts:read"],
  reply: [
    "messages:read",
    "messages:send",
    "artefacts:read",
    "artefacts:write",
  ],
} as const satisfies Record<ShareAccess, readonly ShareScope[]>;

const EXTRA_SCOPES = CONTACT_SCOPE_OPTIONS.filter(
  (scope) => !ACCESS_SCOPES.reply.some((item) => item === scope),
);

export interface ShareThreadRoot {
  readonly id: string;
  readonly label: string;
}

export interface ShareThreadFacts {
  readonly id: string;
  readonly messageCount: number;
  readonly fileCount: number | undefined;
}

export interface ShareForm {
  readonly conversationId: string;
  readonly mode: ShareMode;
  readonly topic: string;
  readonly pinnedThreadRootId: string;
  readonly selectedRootIds: readonly string[];
  readonly access: ShareAccess;
  readonly extraScopes: readonly ShareScope[];
  readonly expiresInSeconds: ShareExpiryOption;
  readonly requireApproval: boolean;
  readonly aisAnswerAlone: boolean;
  readonly note: string;
}

export function createShareForm(input: {
  readonly conversationId: string;
  readonly threadRootId?: string | undefined;
}): ShareForm {
  return {
    conversationId: input.conversationId,
    mode: input.threadRootId === undefined ? "new_thread" : "existing_thread",
    topic: "",
    pinnedThreadRootId: input.threadRootId ?? "",
    selectedRootIds: [],
    access: "reply",
    extraScopes: [],
    expiresInSeconds: "604800",
    requireApproval: true,
    aisAnswerAlone: false,
    note: "",
  };
}

export function isShareExpiryOption(value: string): value is ShareExpiryOption {
  return SHARE_EXPIRY_OPTIONS.some((option) => option.id === value);
}

export function isShareMode(value: string): value is ShareMode {
  return Object.hasOwn(SHARE_MODE_LABELS, value);
}

export function extraScopesFor(access: ShareAccess): readonly ShareScope[] {
  return access === "reply"
    ? EXTRA_SCOPES
    : EXTRA_SCOPES.filter((scope) => scope.endsWith(":read"));
}

export function describeShareScope(scope: ShareScope): string {
  const words = describeGrantScopes([scope]).join("");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function describeShareWindow(
  historyMode: InvitationRow["historyMode"],
): string {
  switch (historyMode) {
    case "thread_only":
      return "One Thread";
    case "none":
      return "New Threads";
    case "selected":
      return "Selected Threads and new Threads";
    case "authorised":
      return "Full channel";
    default: {
      const unreachable: never = historyMode;
      return unreachable;
    }
  }
}

type ShareWindow = Pick<
  CreateInvitationInputDto,
  "historyMode" | "topic" | "pinnedThreadRootId" | "selectedRootMessageIds"
>;

function shareWindowOf(form: ShareForm): ShareWindow | undefined {
  switch (form.mode) {
    case "new_thread": {
      const topic = form.topic.trim();
      return topic.length === 0 || [...topic].length > MAX_TOPIC_CODE_POINTS
        ? undefined
        : { historyMode: "thread_only", topic };
    }
    case "existing_thread":
      return UUID_PATTERN.test(form.pinnedThreadRootId)
        ? {
            historyMode: "thread_only",
            pinnedThreadRootId: form.pinnedThreadRootId,
          }
        : undefined;
    case "channel_new":
      return { historyMode: "none" };
    case "selected_threads":
      return form.selectedRootIds.length < 1 ||
        form.selectedRootIds.length > MAX_SELECTED_ROOTS ||
        !form.selectedRootIds.every((id) => UUID_PATTERN.test(id))
        ? undefined
        : {
            historyMode: "selected",
            selectedRootMessageIds: form.selectedRootIds,
          };
    case "channel_all":
      return { historyMode: "authorised" };
    default: {
      const unreachable: never = form.mode;
      return unreachable;
    }
  }
}

export function buildShareInput(
  form: ShareForm,
): CreateInvitationInputDto | undefined {
  const window = shareWindowOf(form);
  const note = form.note.trim();
  if (
    window === undefined ||
    !UUID_PATTERN.test(form.conversationId) ||
    [...note].length > MAX_NOTE_CODE_POINTS
  ) {
    return undefined;
  }
  const granted: readonly ShareScope[] = [
    ...ACCESS_SCOPES[form.access],
    ...extraScopesFor(form.access).filter((scope) =>
      form.extraScopes.includes(scope),
    ),
  ];
  const seconds = Number(form.expiresInSeconds);
  return {
    conversationId: form.conversationId,
    accessMode: "web_view",
    ...window,
    scopes: CONTACT_SCOPE_OPTIONS.filter((scope) => granted.includes(scope)),
    requireApproval: form.requireApproval,
    ...(form.aisAnswerAlone ? { aisAnswerAlone: true } : {}),
    expiresInSeconds: seconds,
    credentialTtlSeconds: seconds,
    ...(note ? { note } : {}),
  };
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function describeThread(thread: ShareThreadFacts | undefined): string {
  if (thread === undefined)
    return "The guest sees each message and file in this Thread, old and new.";
  const messages =
    thread.messageCount === 1
      ? "the message"
      : `all ${thread.messageCount} messages`;
  const files =
    thread.fileCount === undefined
      ? " and their files"
      : thread.fileCount === 0
        ? ""
        : ` and ${countOf(thread.fileCount, "file")}`;
  return `The guest sees ${messages}${files} in this Thread, and each new one.`;
}

export function describeGuestView(
  form: ShareForm,
  thread?: ShareThreadFacts,
): string {
  const entry = form.requireApproval
    ? "you let the guest in"
    : "the guest joins";
  switch (form.mode) {
    case "new_thread":
      return "The guest sees only the new Thread that starts with your topic.";
    case "existing_thread":
      return describeThread(
        thread?.id === form.pinnedThreadRootId ? thread : undefined,
      );
    case "channel_new":
      return `The guest sees only the Threads that start after ${entry}.`;
    case "selected_threads": {
      const count = form.selectedRootIds.length;
      const selected =
        count === 0
          ? "the Threads that you select"
          : count === 1
            ? "the Thread that you selected"
            : `the ${count} Threads that you selected`;
      return `The guest sees ${selected}, and each Thread that starts after ${entry}.`;
    }
    case "channel_all":
      return "The guest sees each message in this channel with its files, old and new. The guest also sees each file that a person or another guest uploads here.";
    default: {
      const unreachable: never = form.mode;
      return unreachable;
    }
  }
}

export function buildShareMessage(input: {
  readonly url: string;
  readonly inviter?: string | undefined;
}): string {
  const inviter = input.inviter?.trim();
  const opening = inviter
    ? `${inviter} wants to talk with you and your AI:`
    : "Talk with us and our AI in Nech:";
  return `${opening} ${input.url} Open it in a browser, or give it to ChatGPT, Claude Code, Codex or the AI that you use.`;
}

export function shareThreadRootsOf(
  messages: readonly WebConversationMessage[],
  conversationId: string,
): readonly ShareThreadRoot[] {
  return messages
    .filter(
      (message) =>
        message.conversationId === conversationId &&
        message.threadRootMessageId === null &&
        message.status === "live",
    )
    .slice(0, MAX_SELECTED_ROOTS)
    .map((message) => {
      const text = message.blocks.find((block) => block.type === "text");
      const preview =
        text?.type === "text"
          ? text.text.slice(0, 80)
          : nameMessageFiles(message.blocks) || `Message ${message.sequence}`;
      return {
        id: message.id,
        label: `${formatSenderName(message)} · ${preview}`,
      };
    });
}

export function shareThreadFactsOf(thread: {
  readonly root: WebConversationMessage;
  readonly replies: readonly WebConversationMessage[];
  readonly hasMore: boolean;
}): ShareThreadFacts {
  const files = new Set(
    [thread.root, ...thread.replies].flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === "artefact_ref" ? [block.artefactId] : [],
      ),
    ),
  );
  return {
    id: thread.root.id,
    messageCount: thread.root.replyCount + 1,
    fileCount: thread.hasMore ? undefined : files.size,
  };
}
