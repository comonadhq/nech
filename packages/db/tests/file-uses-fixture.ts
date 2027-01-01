import { randomUUID } from "node:crypto";
import { parseArtefactId, type KnowledgeRequestId } from "@nech/auth";
import {
  answerKnowledgeRequestInTx,
  createHandoffInTx,
  createMemoryInTx,
  requestApprovalInTx,
  type RlsTx,
} from "@nech/db";
import { must, type Fixture } from "./b17-schema-counts.test";
import { sendInTx, type StoredFile } from "./message-files-fixture";
import { ask, key, office } from "./pending-messages-fixture";

export const PARAMETERS_HASH =
  "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

export async function fairOffice(f: Fixture) {
  const { alice, person, ai, chat, guest } = await office(f);
  const bob = await person();
  const claude = await ai(alice);
  await f.admin`update private.credentials set scopes = scopes || '{artefacts:write}' where participant_id = ${claude.id}`;
  const room = await chat(alice, bob, claude);
  const other = await chat(alice, bob, claude);
  const question = () => ask(f, alice, bob, other);
  const source = (file: StoredFile) => [
    { kind: "artefact_version" as const, artefactVersionId: file.version },
  ];
  const uses = {
    message: (file) => (tx) => sendInTx(tx, room, { files: [file] }),
    approval: (file) => (tx) =>
      requestApprovalInTx(tx, {
        action: "publish",
        parametersSha256: PARAMETERS_HASH,
        parameters: {},
        artefactVersionId: file.version,
        artefactSha256: "a".repeat(64),
        conversationId: room,
        requiredApproverParticipantId: alice.id,
        reason: "Publish",
        consequences: "Everybody sees it",
        idempotencyKey: randomUUID(),
        expiresInSeconds: null,
      }),
    handoff: (file) => (tx) =>
      createHandoffInTx(tx, bob.principal, {
        conversationId: other,
        recipientParticipantId: alice.id,
        requestId: null,
        title: "The sign",
        objective: "Print it",
        summary: "The drawing is done",
        expectedResult: "A printed sign",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        items: [
          {
            itemKind: "artefact_version",
            sourceConversationId: room,
            artefactId: must(parseArtefactId(file.artefact)),
            artefactVersionId: file.version,
            note: null,
          },
        ],
        idempotencyKey: key(),
      }),
    answer: (file, asked) => (tx) =>
      answerKnowledgeRequestInTx(tx, bob.principal, {
        knowledgeRequestId: asked,
        outcome: "answered",
        answer: "It stands on the drawing.",
        note: null,
        sources: source(file),
        uncertainties: [],
        asOfAt: null,
        idempotencyKey: key(),
      }),
    fact: (file) => (tx) =>
      createMemoryInTx(tx, bob.principal, {
        scope: "personal",
        conversationId: null,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "The colour of the sign",
          summary: null,
          body: "It is green",
          tags: [],
          knowledgeDomains: [],
        },
        sources: source(file),
        replacesMemoryId: null,
        idempotencyKey: key(),
      }),
  } satisfies Record<
    string,
    (
      file: StoredFile,
      asked: KnowledgeRequestId,
    ) => (tx: RlsTx) => Promise<Answer>
  >;
  return { alice, bob, claude, room, other, person, guest, question, uses };
}

export type Answer =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly _tag: string } };
