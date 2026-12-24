import { expect, test } from "bun:test";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { buildOpenApiDocument } from "../src/openapi";
import { complianceApi } from "./b23-doors.test";
import { field, record } from "./support/agent-access";

const OWNER_ONLY =
  "Only an owner of the Workspace can export it. An export has the private Conversations of each person.";
const REQUESTER_ONLY =
  "Only the owner of the Workspace who made this export can download it.";

test("[control:export-owner-only] only a person with the role owner creates, lists, gets and downloads an export", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const others = [
        { name: "second owner", role: "owner", user: crypto.randomUUID() },
        { name: "admin", role: "admin", user: crypto.randomUUID() },
        { name: "member", role: "member", user: crypto.randomUUID() },
      ] as const;
      const everyone = [{ name: "owner", user: f.user }, ...others] as const;
      for (const { name, role, user } of others) {
        await f.admin`insert into public.participants (workspace_id, kind, role, user_id, display_name) values (${f.ws}, 'human', ${role}, ${user}, ${name})`;
      }
      const made = await api.request("/v1/exports", "POST", {
        idempotencyKey: "first",
      });
      expect(made.status).toBe(201);
      const exportId = field(await made.json(), "exportId");

      const answers = await Promise.all(
        everyone.map(async ({ name, user }) => {
          const answer = async (
            path: string,
            method = "GET",
            body?: unknown,
          ) => {
            const response = await api.request(path, method, body, user);
            return response.status === 403
              ? field(record(await response.json()).error, "message")
              : response.status;
          };
          return [
            name,
            {
              create: await answer("/v1/exports", "POST", {
                idempotencyKey: `again-${name}`,
              }),
              list: await answer("/v1/exports"),
              get: await answer(`/v1/exports/${exportId}`),
              download: await answer(`/v1/exports/${exportId}/download`),
            },
          ] as const;
        }),
      );
      const refused = {
        create: OWNER_ONLY,
        list: OWNER_ONLY,
        get: OWNER_ONLY,
        download: REQUESTER_ONLY,
      };
      const permitted = { create: 409, list: 200, get: 200 };
      expect(Object.fromEntries(answers)).toEqual({
        owner: { ...permitted, download: 409 },
        "second owner": { ...permitted, download: REQUESTER_ONLY },
        admin: refused,
        member: refused,
      });
      const [stored] =
        await f.admin`select count(*)::int as exports from public.workspace_exports where workspace_id = ${f.ws}`;
      expect(stored?.exports).toBe(1);
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:export-admin-keeps-activity] an admin still reads Audit Events and retention", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      await f.admin`update public.participants set role = 'admin' where id = ${f.owner}`;
      expect({
        audit: (await api.request("/v1/audit")).status,
        retention: (await api.request("/v1/retention")).status,
      }).toEqual({ audit: 200, retention: 200 });
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:export-owner-documented] the API document names only the owner for each door that refuses an admin", () => {
  const ownerDoors = Object.values(
    buildOpenApiDocument(listProjectedDoors(createAppRouter())).paths,
  )
    .flatMap((path) => Object.values(record(path)))
    .map(record)
    .filter((door) => JSON.stringify(door["x-nech-roles"]) === '["owner"]');
  expect(
    ownerDoors
      .map((door) => [
        door.operationId,
        record(record(door.responses)["403"]).description,
      ])
      .sort(),
  ).toEqual(
    [
      "exports.create",
      "exports.download",
      "exports.get",
      "exports.list",
      "workspaces.cancelDeletion",
      "workspaces.rename",
      "workspaces.requestDeletion",
    ].map((id) => [id, "Workspace owner required"]),
  );
});
