import { expect, test } from "bun:test";
import { fixture, must } from "../../db/tests/b17-schema-counts.test";
import { createProcessRuntime, createRlsProcessLayer } from "../src";

test("[control:b18-runtime-connect-origin] Invitations use the configured Connect origin and default to the API", () =>
  fixture(async ({ db, human, conv }) => {
    const publicApiOrigin = "https://api.nech.example";
    for (const [options, expected] of [
      [{ publicApiOrigin }, publicApiOrigin],
      [
        { publicApiOrigin, publicConnectOrigin: "https://app.nech.example/" },
        "https://app.nech.example",
      ],
    ] as const) {
      const runtime = createProcessRuntime(createRlsProcessLayer(db), options);
      try {
        const created = must(
          await runtime.runCreateInvitation(human, { conversationId: conv }),
        );
        expect(created.url).toBe(expected + "/connect/" + created.token);
      } finally {
        await runtime.dispose();
      }
    }
  }));
