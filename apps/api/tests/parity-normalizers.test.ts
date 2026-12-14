import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  checkErrorParity,
  checkHumanErrorParity,
  normalizeGenericMcpResponse,
  normalizeGenericRestResponse,
  normalizeGenericTrpcResponse,
} from "../src/parity";

function rawRestError(
  code: string,
  message: string,
  details?: unknown,
): string {
  return JSON.stringify({
    error:
      details !== undefined ? { code, message, details } : { code, message },
  });
}

function rawTrpcError(
  code: string,
  message: string,
  details?: unknown,
): string {
  return JSON.stringify({
    error: {
      message,
      code: -32009,
      data: {
        code: "CONFLICT",
        httpStatus: 409,
        apiError:
          details !== undefined
            ? { code, message, details }
            : { code, message },
      },
    },
  });
}

function rawMcpError(
  code: string,
  message: string,
  details?: unknown,
  withStructuredContent: boolean = false,
): string {
  const errorPayload = {
    error:
      details !== undefined ? { code, message, details } : { code, message },
  };
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(errorPayload) }],
      ...(withStructuredContent ? { structuredContent: errorPayload } : {}),
    },
  });
}

describe("apps/api parity normalizers and MEMORY_VERSION_CONFLICT details comparator", () => {
  test("[control:b15-parity-normalizers] verifies all 9 positive and negative conflict-detail normalization cases across REST, tRPC, MCP, and human doors", () => {
    const memoryId = randomUUID();
    const otherMemoryId = randomUUID();
    const msg = "memory record version changed before write";
    const expected = { memoryId, currentVersion: 3 };

    const restOk = normalizeGenericRestResponse(
      409,
      false,
      rawRestError("MEMORY_VERSION_CONFLICT", msg, expected),
    );
    const trpcOk = normalizeGenericTrpcResponse(
      409,
      false,
      rawTrpcError("MEMORY_VERSION_CONFLICT", msg, expected),
    );
    const mcpOk = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("MEMORY_VERSION_CONFLICT", msg, expected),
    );
    const mcpUnknown = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("INVALID_INPUT", "unknown tool"),
    );

    const passAll3 = checkErrorParity(
      "case-1-all-equal",
      "MEMORY_VERSION_CONFLICT",
      { trpc: trpcOk, rest: restOk, mcp: mcpOk },
      expected,
    );
    expect(passAll3.matched).toBe(true);

    const passHuman = checkHumanErrorParity(
      "case-1b-human-equal",
      "MEMORY_VERSION_CONFLICT",
      { trpc: trpcOk, rest: restOk, mcp: mcpUnknown },
      expected,
    );
    expect(passHuman.matched).toBe(true);

    const omittedExpected = checkErrorParity(
      "case-1c-omitted-expected-details",
      "MEMORY_VERSION_CONFLICT",
      { trpc: trpcOk, rest: restOk, mcp: mcpOk },
    );
    expect(omittedExpected.matched).toBe(false);

    const restNoDetails = normalizeGenericRestResponse(
      409,
      false,
      rawRestError("MEMORY_VERSION_CONFLICT", msg),
    );
    expect(!restNoDetails.ok && restNoDetails.code === "INTERNAL_ERROR").toBe(
      true,
    );
    expect(
      checkErrorParity(
        "case-2-rest-missing-details",
        "MEMORY_VERSION_CONFLICT",
        { trpc: trpcOk, rest: restNoDetails, mcp: mcpOk },
        expected,
      ).matched,
    ).toBe(false);

    const trpcNoDetails = normalizeGenericTrpcResponse(
      409,
      false,
      rawTrpcError("MEMORY_VERSION_CONFLICT", msg),
    );
    expect(!trpcNoDetails.ok && trpcNoDetails.code === "INTERNAL_ERROR").toBe(
      true,
    );
    expect(
      checkErrorParity(
        "case-3-trpc-missing-details",
        "MEMORY_VERSION_CONFLICT",
        { trpc: trpcNoDetails, rest: restOk, mcp: mcpOk },
        expected,
      ).matched,
    ).toBe(false);

    const mcpNoDetails = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("MEMORY_VERSION_CONFLICT", msg),
    );
    expect(!mcpNoDetails.ok && mcpNoDetails.code === "INTERNAL_ERROR").toBe(
      true,
    );
    expect(
      checkErrorParity(
        "case-4-mcp-missing-details",
        "MEMORY_VERSION_CONFLICT",
        { trpc: trpcOk, rest: restOk, mcp: mcpNoDetails },
        expected,
      ).matched,
    ).toBe(false);

    expect(
      checkErrorParity(
        "case-5-all-three-missing-details",
        "MEMORY_VERSION_CONFLICT",
        { trpc: trpcNoDetails, rest: restNoDetails, mcp: mcpNoDetails },
        expected,
      ).matched,
    ).toBe(false);

    const wrongIdDetails = { memoryId: otherMemoryId, currentVersion: 3 };
    const wrongIdRest = normalizeGenericRestResponse(
      409,
      false,
      rawRestError("MEMORY_VERSION_CONFLICT", msg, wrongIdDetails),
    );
    const wrongIdTrpc = normalizeGenericTrpcResponse(
      409,
      false,
      rawTrpcError("MEMORY_VERSION_CONFLICT", msg, wrongIdDetails),
    );
    const wrongIdMcp = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("MEMORY_VERSION_CONFLICT", msg, wrongIdDetails),
    );
    expect(
      checkErrorParity(
        "case-6a-all-wrong-memory-id",
        "MEMORY_VERSION_CONFLICT",
        { trpc: wrongIdTrpc, rest: wrongIdRest, mcp: wrongIdMcp },
        expected,
      ).matched,
    ).toBe(false);
    expect(
      checkHumanErrorParity(
        "case-6b-human-wrong-memory-id",
        "MEMORY_VERSION_CONFLICT",
        { trpc: wrongIdTrpc, rest: wrongIdRest, mcp: mcpUnknown },
        expected,
      ).matched,
    ).toBe(false);

    const wrongVerDetails = { memoryId, currentVersion: 2 };
    const wrongVerRest = normalizeGenericRestResponse(
      409,
      false,
      rawRestError("MEMORY_VERSION_CONFLICT", msg, wrongVerDetails),
    );
    const wrongVerTrpc = normalizeGenericTrpcResponse(
      409,
      false,
      rawTrpcError("MEMORY_VERSION_CONFLICT", msg, wrongVerDetails),
    );
    const wrongVerMcp = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("MEMORY_VERSION_CONFLICT", msg, wrongVerDetails),
    );
    expect(
      checkErrorParity(
        "case-7a-all-wrong-version",
        "MEMORY_VERSION_CONFLICT",
        { trpc: wrongVerTrpc, rest: wrongVerRest, mcp: wrongVerMcp },
        expected,
      ).matched,
    ).toBe(false);
    expect(
      checkHumanErrorParity(
        "case-7b-human-wrong-version",
        "MEMORY_VERSION_CONFLICT",
        { trpc: wrongVerTrpc, rest: wrongVerRest, mcp: mcpUnknown },
        expected,
      ).matched,
    ).toBe(false);

    const mcpOtherVer = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("MEMORY_VERSION_CONFLICT", msg, {
        memoryId,
        currentVersion: 4,
      }),
    );
    expect(
      checkErrorParity(
        "case-8-mcp-different-version",
        "MEMORY_VERSION_CONFLICT",
        { trpc: trpcOk, rest: restOk, mcp: mcpOtherVer },
        expected,
      ).matched,
    ).toBe(false);

    const mcpWithStructured = normalizeGenericMcpResponse(
      200,
      true,
      rawMcpError("MEMORY_VERSION_CONFLICT", msg, expected, true),
    );
    expect(
      !mcpWithStructured.ok && mcpWithStructured.code === "INTERNAL_ERROR",
    ).toBe(true);
    expect(
      checkErrorParity(
        "case-9-mcp-structured-content-on-error",
        "MEMORY_VERSION_CONFLICT",
        { trpc: trpcOk, rest: restOk, mcp: mcpWithStructured },
        expected,
      ).matched,
    ).toBe(false);
  });
});
