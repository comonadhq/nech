import { expect, test } from "bun:test";
import { canActAsParticipant } from "../src/participant-access";

const CALLER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

test("[control:agent-owner-rule] only the Agent Owner acts as an agent, and only an owner or admin acts as a service or a guest", () => {
  const outcomes = Object.fromEntries(
    (["owner", "admin", "member", "contact"] as const).map((role) => [
      role,
      (["agent", "service", "external_contact", "human"] as const).flatMap(
        (participantKind) =>
          [
            { owner: "own", ownerParticipantId: CALLER },
            { owner: "other", ownerParticipantId: OTHER },
            { owner: "none", ownerParticipantId: null },
          ]
            .filter(({ ownerParticipantId }) =>
              canActAsParticipant(
                { participantId: CALLER, role },
                { participantKind, ownerParticipantId },
              ),
            )
            .map(({ owner }) => `${participantKind}:${owner}`),
      ),
    ]),
  );
  const managed = [
    "agent:own",
    "service:own",
    "service:other",
    "service:none",
    "external_contact:own",
    "external_contact:other",
    "external_contact:none",
  ];
  expect(outcomes).toEqual({
    owner: managed,
    admin: managed,
    member: ["agent:own"],
    contact: ["agent:own"],
  });
});
