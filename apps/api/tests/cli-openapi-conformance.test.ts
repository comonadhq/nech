import { expect, test } from "bun:test";
import { isRecord } from "@nech/runtime";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import {
  CLI_OPERATIONS,
  sandboxConnections,
} from "../../../packages/sdk/cli/src/operations";
import { buildOpenApiDocument, withPathParameters } from "../src/openapi";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { adapterApp } from "./b20-adapter-doors.test";

const doors = listProjectedDoors(createAppRouter());
const doc = withPathParameters(buildOpenApiDocument(doors), doors);

function object(value: unknown) {
  if (!isRecord(value)) throw new Error("Expected an OpenAPI object");
  return value;
}
function variants(
  schema: unknown,
): readonly Readonly<Record<string, unknown>>[] {
  const root = object(schema);
  const union = root.anyOf ?? root.oneOf;
  return Array.isArray(union) ? union.flatMap(variants) : [root];
}
function includesPointer(schema: unknown, path: readonly string[]): boolean {
  const [key, ...rest] = path;
  if (!key) return true;
  return variants(schema).some((branch) => {
    const next =
      key === "*"
        ? branch.items
        : isRecord(branch.properties)
          ? branch.properties[key]
          : undefined;
    return next !== undefined && includesPointer(next, rest);
  });
}
function jsonSchema(contentOwner: unknown) {
  return object(object(object(contentOwner).content)["application/json"])
    .schema;
}

test("[control:b16-cli-openapi] every operation conforms to the door, including nested reads", () => {
  expect(CLI_OPERATIONS).toHaveLength(115);
  const { paths } = doc;
  expect(new Set(CLI_OPERATIONS.map((op) => op.id)).size).toBe(
    CLI_OPERATIONS.length,
  );
  for (const op of [...CLI_OPERATIONS, sandboxConnections]) {
    const route = object(paths[op.path]?.[op.method.toLowerCase()]);
    expect(route.operationId).toBe(op.id);
    const fields = new Set<string>();
    const required = new Set<string>();
    if (op.method === "DELETE") expect(route.requestBody).toBeUndefined();
    if (op.method === "POST" || op.method === "PUT" || op.method === "PATCH") {
      const branches = variants(jsonSchema(route.requestBody));
      for (const branch of branches) {
        for (const k of Object.keys(object(branch.properties ?? {})))
          fields.add(k);
        if (Array.isArray(branch.required))
          for (const k of branch.required) {
            if (typeof k !== "string")
              throw new Error("Invalid required field");
            expect(op.inputFields, op.id).toContain(k);
            if (
              branches.every(
                (b) => Array.isArray(b.required) && b.required.includes(k),
              )
            )
              required.add(k);
          }
      }
    }
    if (Array.isArray(route.parameters)) {
      for (const param of route.parameters) {
        if (
          isRecord(param) &&
          (param.in === "query" || param.in === "path") &&
          typeof param.name === "string"
        ) {
          fields.add(param.name);
          if (param.in === "path" || param.required === true)
            required.add(param.name);
        }
      }
    }
    expect(
      op.inputFields.filter((f) => !fields.has(f)),
      op.id,
    ).toEqual([]);
    expect([...required].sort(), op.id).toEqual(
      [...op.requiredInputFields].sort(),
    );
    expect([...required].every((k) => op.inputFields.includes(k))).toBe(true);
    expect(fields.has("idempotencyKey")).toBe(op.idempotencyKey);
    const responses = object(route.responses);
    for (const pointer of op.readsOutputFields) {
      expect(pointer.startsWith("/")).toBe(true);
      expect(
        includesPointer(
          jsonSchema(responses["201"] ?? responses["200"]),
          pointer.slice(1).split("/"),
        ),
        op.id + pointer,
      ).toBe(true);
    }
  }
});
test("[control:b21-cli-openapi-paths] served paths and required fields agree with the CLI", () =>
  fixture(async (f) => {
    for (const [path, methods] of Object.entries(doc.paths)) {
      for (const operation of Object.values(methods)) {
        const op = object(operation);
        const params = Array.isArray(op.parameters)
          ? op.parameters.map(object)
          : [];
        const moved = params.filter((p) => p.in === "path");
        expect(moved.map((p) => p.name)).toEqual(
          [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]),
        );
        for (const p of moved) {
          expect(p.required).toBe(true);
          expect(params.filter((q) => q.name === p.name)).toHaveLength(1);
          if (op.requestBody)
            for (const branch of variants(jsonSchema(op.requestBody))) {
              expect(
                Object.keys(object(branch.properties ?? {})),
              ).not.toContain(p.name);
              expect(branch.required ?? []).not.toContain(p.name);
            }
        }
        if (op.operationId === "adapters.listBindings")
          expect(moved.map((p) => p.name)).toEqual(["adapterId"]);
        if (op.operationId === "approvals.get") {
          expect(params).toContainEqual(
            expect.objectContaining({
              name: "approvalId",
              in: "query",
              required: true,
            }),
          );
          expect(
            params
              .filter(
                (p) =>
                  p.in === "path" || (p.in === "query" && p.required === true),
              )
              .map((p) => p.name),
          ).toEqual(["approvalId"]);
        }
      }
    }
    for (const op of CLI_OPERATIONS)
      for (const [, name] of op.path.matchAll(/\{(\w+)\}/g))
        if (name !== undefined) expect(op.requiredInputFields).toContain(name);
    const { app, runtime } = adapterApp(f);
    try {
      const response = await app.request("/openapi.json");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(doc);
    } finally {
      await runtime.dispose();
    }
  }));
