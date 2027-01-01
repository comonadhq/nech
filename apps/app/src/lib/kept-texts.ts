import type { ChatScope, Draft, KeptText } from "./chat-memory";
import { CHOOSE_AGAIN } from "./chosen-files";
import {
  array,
  bool,
  exact,
  integer,
  nullable,
  optional,
  string,
  timestamp,
} from "./dto-guards";

const VERSION = 1;

type Decision = "as it is" | "only its name" | "not kept";
type AsItIs<Decisions extends Record<keyof Draft, Decision>> = {
  readonly [
    Field in keyof Draft as Decisions[Field] extends "as it is" ? Field : never
  ]: Draft[Field];
};

type StoredDraft = AsItIs<{
  text: "as it is";
  artefactVersionIds: "as it is";
  syncExternal: "as it is";
  isAlsoForChannel: "as it is";
  messageKey: "as it is";
  scheduleAt: "as it is";
  mayHaveArrived: "as it is";
  files: "only its name";
  leftOutCount: "not kept";
}> & {
  readonly files: readonly {
    readonly name: string;
    readonly refusal: string;
  }[];
};

interface StoredText {
  readonly place: string;
  readonly draft: StoredDraft;
  readonly sentFrom: ChatScope | null;
  readonly isRefused: boolean;
}

const isStored = exact<{
  readonly version: number;
  readonly texts: readonly StoredText[];
}>({
  version: integer(VERSION, VERSION),
  texts: array(
    exact<StoredText>({
      place: string,
      draft: exact<StoredDraft>({
        text: string,
        artefactVersionIds: array(string),
        syncExternal: optional(bool),
        isAlsoForChannel: bool,
        messageKey: string,
        scheduleAt: optional(timestamp),
        mayHaveArrived: bool,
        files: array(exact({ name: string, refusal: string })),
      }),
      sentFrom: nullable(
        exact<ChatScope>({
          workspaceId: string,
          workspaceSlug: string,
          participantId: string,
          conversationId: string,
          threadRootMessageId: optional(string),
          label: string,
          href: string,
        }),
      ),
      isRefused: bool,
    }),
  ),
});

export function writeTexts(texts: readonly KeptText[]): string | null {
  if (texts.length === 0) return null;
  const stored = texts.map(
    ({ place, draft, sentFrom, isRefused }): StoredText => ({
      place,
      draft: {
        text: draft.text,
        artefactVersionIds: draft.artefactVersionIds,
        syncExternal: draft.syncExternal,
        isAlsoForChannel: draft.isAlsoForChannel,
        messageKey: draft.messageKey,
        scheduleAt: draft.scheduleAt,
        mayHaveArrived: draft.mayHaveArrived,
        files: draft.files.map(({ name, refusal }) => ({
          name,
          refusal: refusal ?? CHOOSE_AGAIN,
        })),
      },
      sentFrom,
      isRefused,
    }),
  );
  return JSON.stringify({ version: VERSION, texts: stored });
}

export function readTexts(copy: string): readonly KeptText[] {
  const stored: unknown = JSON.parse(copy);
  if (!isStored(stored)) return [];
  return stored.texts.map(({ draft, ...text }) => ({
    ...text,
    draft: {
      ...draft,
      syncExternal: draft.syncExternal,
      leftOutCount: 0,
      files: draft.files.map(({ name, refusal }) => ({
        id: crypto.randomUUID(),
        file: new File([], name),
        name,
        refusal,
      })),
    },
  }));
}
