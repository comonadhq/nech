import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { authenticateAdapterSender, parseAdapterId } from "@nech/auth";
import { createPgAdapterLookupStore } from "@nech/db";
import { isRecord } from "@nech/runtime";
import {
  emailFixture,
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { adapterApp, provision } from "./b20-adapter-doors.test";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { extractApiErrorSpec } from "../src/errors";
import { buildOpenApiDocument, withPathParameters } from "../src/openapi";
const doors = listProjectedDoors(createAppRouter());
test("[control:b21-door-counts] the pre-billing doors retain their access and MCP projections", () => {
  const legacy = doors.filter(
    (d) =>
      ![
        "audit.list",
        "audit.get",
        "retention.get",
        "retention.update",
        "messages.redactCorrelated",
        "exports.create",
        "exports.list",
        "exports.get",
        "workspaces.requestDeletion",
        "workspaces.cancelDeletion",
        "workspaces.rename",
      ].includes(d.procedurePath) &&
      !d.procedurePath.startsWith("billing.") &&
      !d.procedurePath.startsWith("oversight.") &&
      d.procedurePath !== "participants.renameAgent" &&
      d.procedurePath !== "participants.describeAgent" &&
      d.procedurePath !== "participants.revokeAgent",
  );
  expect(legacy).toHaveLength(164);
  expect(legacy.filter((d) => d.meta.access === "human")).toHaveLength(44);
  expect(legacy.filter((d) => "mcp" in d.meta)).toHaveLength(107);
});
test("[control:b21-openapi-secret] only secret responses carry the OpenAPI flag", () => {
  const { paths } = withPathParameters(buildOpenApiDocument(doors), doors);
  const key = "x-nech-secret-response";
  const link = paths["/v1/me/adapters/{adapterId}/link-code"]?.post;
  expect(isRecord(link) && link[key]).toBe(true);
  const flagged = Object.values(paths)
    .flatMap((path) => Object.values(path))
    .flatMap((op) =>
      isRecord(op) && op[key] === true ? [op.operationId] : [],
    );
  const expected = doors
    .filter((d) => "secretResponse" in d.meta && d.meta.secretResponse === true)
    .map((d) => d.procedurePath);
  expect(expected).toHaveLength(15);
  expect(expected).toContain("workspaces.createInvite");
  expect(flagged.sort()).toEqual(expected.sort());
  const humanSecretDoors = new Set([
    "adapters.createLinkCode",
    "artefacts.startUpload",
    "oauth.approve",
    "connections.issueCredential",
    "connections.rotateCredential",
    "connections.setSigningSecret",
    "contacts.rotateCredential",
  ]);
  for (const d of doors) {
    if (d.meta.access !== "human" || humanSecretDoors.has(d.procedurePath))
      continue;
    const { method, path } = d.meta.rest;
    expect(paths[path]?.[method.toLowerCase()]).not.toHaveProperty(key);
  }
});
test("[control:b21-adapters-available] members see active workspace adapters without credentials", () =>
  emailFixture(async (f) =>
    fixture(async (other) => {
      const { app, runtime } = adapterApp(f),
        foreign = adapterApp(other);
      try {
        const member = randomUUID();
        await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${randomUUID()},${f.ws},'human','member',${member},'Member')`;
        const email = await provision(f, "email", runtime);
        await provision(other, "telegram", foreign.runtime);
        const telegram = await provision(f, "telegram", runtime);
        must(
          await runtime.runSetAdapter(f.human, {
            adapterId: telegram.adapterId,
            kind: "telegram",
            expectedVersion: 1,
            settings: {
              displayName: "Team",
              telegramBotUsername: "team_bot",
              status: "disabled",
            },
          }),
        );
        const res = await app.request("/v1/me/adapters", {
          headers: {
            authorization: "Bearer " + signHumanTestJwt(member),
            "X-Nech-Workspace-Id": f.ws,
          },
        });
        expect(res.status).toBe(200);
        const body = await res.text();
        expect(JSON.parse(body)).toEqual({
          adapters: [
            {
              adapterId: email.adapterId,
              kind: "email",
              displayName: "Team",
              emailReplyDomain: "example.org",
              telegramBotUsername: null,
            },
          ],
        });
        for (const secret of [
          "emailFrom",
          "status",
          "version",
          email.secret,
          email.key,
          email.token,
        ])
          expect(body).not.toContain(secret);
        must(
          await runtime.runBindMyEmailAdapter(f.human, {
            adapterId: email.adapterId,
            email: "ada@example.org",
          }),
        );
        const actor = must(
          await authenticateAdapterSender(
            createPgAdapterLookupStore(f.db),
            must(parseAdapterId(email.adapterId)),
            { kind: "email", email: "ada@example.org" },
          ),
        );
        const door = doors.find(
          (d) => d.procedurePath === "adapters.listAvailable",
        );
        if (door === undefined) throw Error("Missing adapter door");
        expect(
          await door
            .invoke(
              { auth: { authenticated: true, principal: actor }, runtime },
              {},
            )
            .catch(extractApiErrorSpec),
        ).toMatchObject({ httpStatus: 403, code: "FORBIDDEN" });
      } finally {
        await runtime.dispose();
        await foreign.runtime.dispose();
      }
    }),
  ));
