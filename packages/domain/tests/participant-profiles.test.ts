import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit } from "effect";
import { parseParticipantId } from "@nech/auth";
import {
  decodeHandleListCursor,
  encodeHandleListCursor,
  MAX_DISCOVERY_FILTER_TAGS,
  MAX_HANDLE_LENGTH,
  MAX_PROFILE_CAPABILITIES,
  MAX_PROFILE_DESCRIPTION_CODE_POINTS,
  MAX_PROFILE_KNOWLEDGE_DOMAINS,
  MIN_HANDLE_LENGTH,
  normalizeHandle,
  normalizeTags,
  parseAdminUpdateParticipantProfileCommand,
  parseFindAgentsQuery,
  parseFindKnowledgeSourcesQuery,
  parseGetParticipantQuery,
  parseUpdateParticipantProfileCommand,
  RESERVED_HANDLES,
} from "../src";

describe("B14 participant profiles, handles, tags, and discovery domain rules", () => {
  test("[control:b14-handle-normalize] validates handles, length bounds, and reserved names", () => {
    expect(normalizeHandle("  Alice_Ops-1  ")).toEqual({
      ok: true,
      value: "alice_ops-1",
    });
    expect(normalizeHandle("a".repeat(MIN_HANDLE_LENGTH))).toEqual({
      ok: true,
      value: "a".repeat(MIN_HANDLE_LENGTH),
    });
    expect(normalizeHandle("a".repeat(MAX_HANDLE_LENGTH))).toEqual({
      ok: true,
      value: "a".repeat(MAX_HANDLE_LENGTH),
    });

    for (const bad of [
      "",
      "a",
      "a".repeat(MAX_HANDLE_LENGTH + 1),
      "-leading",
      "_leading",
      "bad.dot",
      "bad space",
      "ümlaut",
      ...RESERVED_HANDLES,
    ]) {
      expect(normalizeHandle(bad).ok).toBe(false);
    }
  });

  test("normalizes tags with ASCII sorting, deduplication, and ceiling checks", () => {
    expect(
      normalizeTags(
        [" TypeScript ", "postgres", "typescript", "a-b:c_1.2"],
        MAX_PROFILE_CAPABILITIES,
        "capabilities",
      ),
    ).toEqual({
      ok: true,
      value: ["a-b:c_1.2", "postgres", "typescript"],
    });

    expect(
      normalizeTags(["_bad"], MAX_PROFILE_CAPABILITIES, "capabilities").ok,
    ).toBe(false);
    expect(
      normalizeTags(["has space"], MAX_PROFILE_CAPABILITIES, "capabilities").ok,
    ).toBe(false);
    expect(
      normalizeTags(["a".repeat(65)], MAX_PROFILE_CAPABILITIES, "capabilities")
        .ok,
    ).toBe(false);

    const exactCap = Array.from(
      { length: MAX_PROFILE_CAPABILITIES },
      (_, idx) => `cap-${idx}`,
    );
    expect(
      normalizeTags(exactCap, MAX_PROFILE_CAPABILITIES, "capabilities").ok,
    ).toBe(true);
    expect(
      normalizeTags(
        [...exactCap, "cap-extra"],
        MAX_PROFILE_CAPABILITIES,
        "capabilities",
      ).ok,
    ).toBe(false);

    const exactDomains = Array.from(
      { length: MAX_PROFILE_KNOWLEDGE_DOMAINS },
      (_, idx) => `dom-${idx}`,
    );
    expect(
      normalizeTags(
        exactDomains,
        MAX_PROFILE_KNOWLEDGE_DOMAINS,
        "knowledgeDomains",
      ).ok,
    ).toBe(true);
  });

  test("encodes and decodes handle list cursors strictly", () => {
    const pid = parseParticipantId(randomUUID());
    expect(pid.ok).toBe(true);
    if (!pid.ok) return;

    const encoded = encodeHandleListCursor({ handle: "alice", id: pid.value });
    expect(decodeHandleListCursor(encoded)).toEqual({
      ok: true,
      value: { handle: "alice", id: pid.value },
    });

    for (const bad of [
      "",
      "not-valid!",
      Buffer.from("{}", "utf8").toString("base64url"),
      Buffer.from(
        JSON.stringify({ handle: "Alice", id: pid.value }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({ handle: "here", id: pid.value }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({ handle: "alice", id: "not-a-uuid" }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({ handle: "alice", id: pid.value, extra: 1 }),
        "utf8",
      ).toString("base64url"),
    ]) {
      expect(decodeHandleListCursor(bad).ok).toBe(false);
    }
  });

  test("parses discovery queries and profile update commands with strict boundaries", () => {
    const pid = randomUUID();
    const getQuery = Effect.runSync(
      parseGetParticipantQuery({ participantId: pid }),
    );
    expect(String(getQuery.participantId)).toBe(pid.toLowerCase());

    const agentsQuery = Effect.runSync(
      parseFindAgentsQuery({
        capabilities: ["SQL", "sql", "ts"],
        query: "  Billing helper  ",
        kinds: ["agent", "agent", "service"],
        limit: 10,
      }),
    );
    expect(agentsQuery.capabilities).toEqual(["sql", "ts"]);
    expect(agentsQuery.query).toBe("Billing helper");
    expect(agentsQuery.kinds).toEqual(["agent", "service"]);
    expect(agentsQuery.limit).toBe(10);

    const defaultAgents = Effect.runSync(parseFindAgentsQuery({}));
    expect(defaultAgents.kinds).toEqual(["agent", "service"]);

    const knowledgeSources = Effect.runSync(
      parseFindKnowledgeSourcesQuery({
        domains: ["Billing", "security", "billing"],
      }),
    );
    expect(knowledgeSources.domains).toEqual(["billing", "security"]);
    expect(knowledgeSources.kinds).toEqual(["human", "agent", "service"]);

    const tooManyFilters = Effect.runSyncExit(
      parseFindKnowledgeSourcesQuery({
        domains: [
          "d-0",
          ...Array.from(
            { length: MAX_DISCOVERY_FILTER_TAGS },
            (_, idx) => `d-${idx + 1}`,
          ),
        ],
      }),
    );
    expect(Exit.isFailure(tooManyFilters)).toBe(true);

    const emptyUpdate = Effect.runSyncExit(
      parseUpdateParticipantProfileCommand({}),
    );
    expect(Exit.isFailure(emptyUpdate)).toBe(true);

    const validSelfUpdate = Effect.runSync(
      parseUpdateParticipantProfileCommand({
        handle: "  Ops_Bot  ",
        description: "  Helps triage incidents  ",
        capabilities: ["Triage", "postgres"],
        knowledgeDomains: ["ops:oncall"],
        expectedRevision: 0,
      }),
    );
    expect(validSelfUpdate.setHandle).toBe(true);
    expect(validSelfUpdate.handle).toBe("ops_bot");
    expect(validSelfUpdate.description).toBe("Helps triage incidents");
    expect(validSelfUpdate.capabilities).toEqual(["postgres", "triage"]);
    expect(validSelfUpdate.knowledgeDomains).toEqual(["ops:oncall"]);
    expect(validSelfUpdate.expectedRevision).toBe(0);

    const clearDescription = Effect.runSync(
      parseUpdateParticipantProfileCommand({
        description: null,
      }),
    );
    expect(clearDescription.setDescription).toBe(true);
    expect(clearDescription.description).toBeNull();

    const tooLongDesc = Effect.runSyncExit(
      parseUpdateParticipantProfileCommand({
        description: "x".repeat(MAX_PROFILE_DESCRIPTION_CODE_POINTS + 1),
      }),
    );
    expect(Exit.isFailure(tooLongDesc)).toBe(true);

    const adminUpdate = Effect.runSync(
      parseAdminUpdateParticipantProfileCommand({
        participantId: pid,
        handle: "renamed-agent",
        expectedRevision: 3,
      }),
    );
    expect(String(adminUpdate.participantId)).toBe(pid.toLowerCase());
    expect(adminUpdate.handle).toBe("renamed-agent");
    expect(adminUpdate.expectedRevision).toBe(3);
  });
});
