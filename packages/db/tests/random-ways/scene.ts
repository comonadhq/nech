import { createHash } from "node:crypto";
import type { ParticipantPrincipal } from "@nech/auth";
import type { TransactionSql } from "postgres";
import { contentOf, type HeldReach, type Text, type Told } from "./law";
import type { Rows } from "./rows";

export interface Somebody {
  readonly id: string;
  readonly principal: ParticipantPrincipal;
}

export interface Place {
  readonly workspaceId: string;
  readonly room: string;
  readonly directChat: string;
  readonly alice: Somebody;
  readonly bob: Somebody;
  readonly claude: Somebody;
  readonly codex: Somebody;
  readonly cursor: Somebody;
  readonly dana: Somebody;
  readonly eli: Somebody;
}

export interface Call {
  readonly by: Somebody;
  readonly chat: string;
  readonly text: string | null;
  readonly root: string | null;
  readonly isBroadcast: boolean;
  readonly cause: string | null;
  readonly mentions: readonly string[];
  readonly file: string | null;
}

export interface Outcome {
  readonly outcome: string;
}

export type Take = (scene: Scene) => Promise<string | null>;

export interface Scene {
  readonly tx: TransactionSql;
  readonly place: Place;
  readonly random: ReturnType<typeof randomFrom>;
  readonly newId: () => string;
  readonly approvedTexts: Map<string, string>;
  readonly refusedTexts: Map<string, number>;
  readonly replacedTexts: Map<string, number>;
  readonly heldTexts: Map<string, HeldReach>;
  readonly heldWords: Map<string, string>;
  readonly outcomes: Map<
    string,
    { readonly call: Call; readonly outcome: string }
  >;
  readonly calls: { readonly key: string; readonly call: Call }[];
  readonly plan: Take[];
  readonly told: Told[];
  rows: Rows;
}

export function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: <T>(items: readonly T[]): T | undefined =>
      items[Math.floor(next() * items.length)],
    chance: (part: number) => next() < part,
  };
}

export const idsFrom = (seed: number, { workspaceId }: Place) => {
  const { next } = randomFrom(~seed);
  return () =>
    `${Math.floor(next() * 2 ** 32)
      .toString(16)
      .padStart(8, "0")}${workspaceId.slice(8)}`;
};

const AUTH_MODES = {
  human: "supabase-jwt",
  machine: "participant-token",
  "external-contact": "external-contact-token",
} as const;

export async function as<T extends Outcome>(
  { tx, place }: Scene,
  { id, principal }: Somebody,
  run: (sp: TransactionSql) => Promise<readonly T[]>,
): Promise<T | string> {
  const user = principal.kind === "human" ? principal.userId : "";
  const credential = principal.kind === "human" ? "" : principal.credentialId;
  const connection = principal.kind === "machine" ? principal.connectionId : "";
  const contact =
    principal.kind === "external-contact" ? principal.contactId : "";
  try {
    return await tx.savepoint(async (sp) => {
      await sp`select set_config('nech.workspace_id', ${place.workspaceId}, true),
        set_config('nech.principal_kind', ${principal.kind}, true), set_config('nech.participant_id', ${id}, true),
        set_config('nech.user_id', ${user}, true), set_config('nech.credential_id', ${credential}, true),
        set_config('nech.connection_id', ${connection}, true), set_config('nech.contact_id', ${contact}, true),
        set_config('nech.auth_mode', ${AUTH_MODES[principal.kind]}, true)`;
      await sp`set local role nech_tenant`;
      const [row] = await run(sp);
      await sp`reset role`;
      return row ?? "nothing";
    });
  } catch (error) {
    return error instanceof Error ? error.message.slice(0, 60) : "refused";
  }
}

export const outcomeOf = (result: Outcome | string) =>
  typeof result === "string" ? result : result.outcome;

export const withoutGuards = (
  { tx }: Scene,
  run: (sp: TransactionSql) => Promise<unknown>,
) =>
  tx.savepoint(async (sp) => {
    await sp`set local session_replication_role = 'replica'`;
    await run(sp);
    await sp`set local session_replication_role = 'origin'`;
  });

export const contentOfCall = ({ text, file }: Pick<Call, "text" | "file">) =>
  contentOf({ text: text ?? "", files: file === null ? null : `only ${file}` });

export const placeOf = (call: Omit<Call, "by">): Text => ({
  id: "",
  chat: call.chat,
  root: call.root,
  cause: call.cause,
  mentions: new Set(call.mentions),
  isBroadcast: call.isBroadcast,
  isEdit: false,
  sequence: Infinity,
  words: contentOfCall(call),
  files: call.file === null ? null : `only ${call.file}`,
});

export const send = async (
  scene: Scene,
  key: string,
  call: Call,
  isReport = false,
) => {
  const outcome = outcomeOf(
    await as(scene, call.by, (sp) => {
      const hash = createHash("sha256")
        .update(JSON.stringify({ ...call, by: call.by.id }))
        .digest("hex");
      return sp<Outcome[]>`
        select outcome from private.append_or_hold_message_in_tx(
          ${call.chat}::uuid, ${key}, ${hash}, ${JSON.stringify(call.text === null ? [] : [{ type: "text", text: call.text }])}::text::jsonb,
          ${call.root}::uuid, ${call.isBroadcast}, ${`{${call.mentions.join(",")}}`}::uuid[], null, null, null,
          ${`{${call.file ?? ""}}`}::uuid[], ${call.cause}::uuid, null, null)`;
    }),
  );
  const first = scene.outcomes.get(key);
  if (first === undefined) scene.outcomes.set(key, { call, outcome });
  if (call.by.principal.kind === "machine")
    scene.told.push({
      ai: call.by.id,
      text: contentOfCall(call),
      outcome,
      question: null,
      place: placeOf(call),
      isReport,
      firstOutcome:
        first !== undefined && first.call === call ? first.outcome : null,
      isRepeat: first !== undefined,
    });
  return outcome;
};
