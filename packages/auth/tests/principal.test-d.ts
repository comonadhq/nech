import type {
  HumanPrincipal,
  OutboxId,
  ParticipantId,
  UserId,
  WorkerPrincipal,
  WorkspaceId,
} from "../src/principal";

// @ts-expect-error raw string cannot be assigned to branded WorkspaceId
const forgedWorkspace: WorkspaceId = "11111111-1111-4111-8111-111111111111";

declare const workspaceId: WorkspaceId;
declare const participantId: ParticipantId;
declare const userId: UserId;
declare const outboxId: OutboxId;

// @ts-expect-error ParticipantId cannot be assigned to WorkspaceId
const mixedId: WorkspaceId = participantId;

// @ts-expect-error unverified object literal cannot satisfy opaque HumanPrincipal
const forgedHuman: HumanPrincipal = {
  kind: "human",
  workspaceId,
  participantId,
  userId,
  scopes: ["messages:send"],
};

// @ts-expect-error unverified object literal cannot satisfy opaque WorkerPrincipal
const forgedWorker: WorkerPrincipal = {
  kind: "worker",
  workspaceId,
  task: "deliver-message",
  outboxId,
};

export type TypeAssertions = readonly [
  typeof forgedWorkspace,
  typeof mixedId,
  typeof forgedHuman,
  typeof forgedWorker,
];
