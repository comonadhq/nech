import { createRlsDb, createPgCredentialLookupStore } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import { expect, test } from "bun:test";
import { createApiApp } from "../src/main";

test("api.nech.ai responses send X-Robots-Tag noindex", async () => {
  const db = createRlsDb({ connectionString: "postgresql://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  try {
    const app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: {
        verify: async () => {
          throw new Error("unexpected auth");
        },
      },
    });
    for (const path of ["/health", "/ready", "/openapi.json"]) {
      const response = await app.request(path);
      expect(response.headers.get("X-Robots-Tag"), path).toBe("noindex");
    }
  } finally {
    await runtime.dispose();
    await db.close();
  }
});
