import { adminUpdateParticipantProfile } from "@nech/db";
import type { Fixture } from "./b17-schema-counts.test";
import type { Somebody } from "./pending-messages-fixture";

export const giveTo = (
  f: Fixture,
  by: Somebody,
  agent: Somebody,
  owner: Somebody | null,
) =>
  adminUpdateParticipantProfile(f.db, by.principal, {
    participantId: agent.id,
    setHandle: false,
    handle: null,
    setDescription: false,
    description: null,
    setCapabilities: false,
    capabilities: null,
    setKnowledgeDomains: false,
    knowledgeDomains: null,
    expectedRevision: null,
    setOwnerParticipantId: true,
    ownerParticipantId: owner?.id ?? null,
  });
