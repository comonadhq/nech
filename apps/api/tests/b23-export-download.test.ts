import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  createWorkerDb,
  runWorkspaceExport,
  runExportExpirySweep,
} from "@nech/runtime";
import {
  fixture,
  first,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import { complianceApi, lockWorkspace } from "./b23-doors.test";

test("[control:b23-export-doors] exports stay available under lock and refuse competing or overdue requests", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      await lockWorkspace(f);
      const create = (idempotencyKey: string) =>
        api.request("/v1/exports", "POST", { idempotencyKey });
      expect((await api.request("/v1/exports", "POST", {})).status).toBe(400);
      const made = await create("export");
      expect(made.status).toBe(201);
      const { exportId } = await made.json();
      expect((await create("export")).status).toBe(200);
      expect((await create("other")).status).toBe(409);
      const listed = await api.request("/v1/exports");
      expect((await listed.json()).exports).toHaveLength(1);
      expect((await api.request("/v1/exports/" + exportId)).status).toBe(200);
      expect(
        (await api.request("/v1/exports/" + crypto.randomUUID())).status,
      ).toBe(404);
      expect(
        (await api.request("/v1/workspace/deletion", "POST", {})).status,
      ).toBe(201);
      await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
      const due = await create("due");
      expect(due.status).toBe(409);
      expect(await due.text()).toContain("deletion_due");
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:b23-export-download] download requires the JWT of an owner and serves the published ZIP with private headers", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    try {
      const made = await api.request("/v1/exports", "POST", {
        idempotencyKey: "download",
      });
      const { exportId } = await made.json();
      const path = "/v1/exports/" + exportId + "/download";
      expect(
        (await api.request("/v1/exports/" + crypto.randomUUID() + "/download"))
          .status,
      ).toBe(404);
      expect((await api.request(path)).status).toBe(409);
      for (const key of ["access_token", "token", "jwt"])
        expect((await api.request(path + "?" + key + "=x")).status).toBe(401);
      for (const method of ["HEAD", "POST", "PUT", "PATCH", "DELETE"]) {
        const res = await api.request(path, method);
        expect(res.status).toBe(405);
        expect(res.headers.get("allow")).toBe("GET");
      }
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${exportId}`;
      expect(await runWorkspaceExport(db, api.storage)).toBe("ready");
      const res = await api.request(path);
      expect(res.status).toBe(200);
      const sha = createHash("sha256")
        .update(Buffer.from(await res.arrayBuffer()))
        .digest("hex");
      const row = first(
        await f.admin`select sha256 from public.workspace_exports where id=${exportId}`,
      );
      expect(row.sha256).toBe(sha);
      for (const [key, value] of Object.entries({
        "Content-Type": "application/zip",
        "Content-Disposition":
          'attachment; filename="workspace-export-' + exportId + '.zip"',
        "Accept-Ranges": "none",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, private",
        "Content-Security-Policy": "sandbox",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Nech-Sha256": sha,
      }))
        expect(res.headers.get(key)).toBe(value);
      await f.admin`update public.workspace_exports set completed_at=now()-interval '8 days',expires_at=now()-interval '1 day' where id=${exportId}`;
      expect((await api.request(path)).status).toBe(409);
      const prefix = f.ws + "/exports/" + exportId + "/";
      api.storage.setRawObject(
        "workspace-exports",
        prefix + "stale.zip",
        new Uint8Array([1]),
      );
      await runExportExpirySweep(db, api.storage);
      expect(api.storage.listKeys("workspace-exports")).toEqual([]);
      expect(
        first(
          await f.admin`select status from public.workspace_exports where id=${exportId}`,
        ),
      ).toEqual({ status: "expired" });
      await f.admin`update public.participants set role='admin' where id=${f.owner}`;
      expect((await api.request(path)).status).toBe(403);
    } finally {
      await db.close();
      await api.runtime.dispose();
    }
  }));
