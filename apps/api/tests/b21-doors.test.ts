import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { API_ERROR_CODES } from "@nech/contracts";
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
test("[control:b21-door-counts] door totals and unchanged database migrations", () => {
  expect(doors).toHaveLength(136);
  expect(doors.filter((d) => "mcp" in d.meta)).toHaveLength(89);
  expect(doors.filter((d) => d.meta.access === "human")).toHaveLength(10);
  expect(API_ERROR_CODES).toHaveLength(43);
  const migrations = readdirSync(
    resolve(import.meta.dir, "../../../packages/supabase/supabase/migrations"),
  )
    .filter((name) => name.endsWith(".sql"))
    .sort();
  expect(migrations).toHaveLength(17);
  expect(migrations.at(-1)).toBe("20261218000100_b20_adapters.sql");
  for (const ref of ["main", "origin/main"]) {
    const base = spawnSync("git", ["merge-base", "HEAD", ref], {
      encoding: "utf8",
    });
    if (base.status === 0 && base.stdout.trim() !== "") {
      const diff = spawnSync(
        "git",
        ["diff", base.stdout.trim(), "--", ":/packages/supabase"],
        { encoding: "utf8" },
      );
      expect(diff.status).toBe(0);
      expect(diff.stdout).toBe("");
      break;
    }
  }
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
  expect(expected).toHaveLength(10);
  expect(flagged.sort()).toEqual(expected.sort());
  for (const d of doors) {
    if (
      d.meta.access !== "human" ||
      d.procedurePath === "adapters.createLinkCode"
    )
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
