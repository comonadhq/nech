import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { MAX_ARTEFACT_UPLOAD_BYTES } from "@nech/domain";
import {
  compressed,
  tiff,
} from "../../../packages/contracts/tests/fixtures/photo-location";
import { field, record } from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";
import { agentToken, answer, withApi } from "./support/upload-api";

const FOUND =
  "Nech found a location in this photo and can’t remove it. Save it as a JPEG and send that copy.";
const UNREADABLE =
  "Nech couldn’t check this photo for location data. Save it as a JPEG and send that copy.";

test("[control:photo-location-original] a 25 MiB TIFF reaches storage unchanged, including its last byte", () =>
  withApi(async (api, f) => {
    const bytes = new Uint8Array(MAX_ARTEFACT_UPLOAD_BYTES);
    bytes.set(tiff(false));
    bytes[bytes.length - 1] = 79;
    const started = await api.send("/v1/artefacts/uploads", {
      conversationId: f.conv,
      idempotencyKey: randomUUID(),
      filename: "window.tif",
      title: "Window",
      sizeBytes: bytes.length,
      mimeType: "image/tiff",
    });
    expect(started.status).toBe(201);
    const result = await api.put(field(started.body, "secret"), bytes);
    expect(result.status).toBe(201);
    const keys = api.objects();
    expect(keys).toHaveLength(1);
    const saved = await api.objectBytes(keys[0] ?? "");
    expect(Buffer.from(saved).equals(bytes)).toBe(true);
  }));

for (const door of [
  "REST",
  "tRPC",
  "multipart",
  "MCP",
  "link",
  "direct",
] as const) {
  test(`[control:photo-location-upload] ${door} refuses a location and unreadable metadata before storage, then keeps the original scan`, () =>
    withApi(async (api, f) => {
      const ai = await agentToken(f);
      const upload = async (bytes: Uint8Array<ArrayBuffer>) => {
        const metadata = {
          conversationId: f.conv,
          idempotencyKey: randomUUID(),
          title: "Window measurements",
          filename: "measurements.tif",
        };
        const publish = {
          ...metadata,
          encoding: "base64",
          content: Buffer.from(bytes).toString("base64"),
        };
        switch (door) {
          case "REST":
            return api.send("/v1/artefacts", publish);
          case "tRPC":
            return api.send("/trpc/artefacts.publish", publish);
          case "MCP":
            return api.send(
              "/mcp",
              rpc("tools/call", {
                name: "publish_artefact",
                arguments: publish,
              }),
              ai.token,
            );
          case "multipart": {
            const form = new FormData();
            for (const [name, value] of Object.entries(metadata))
              form.append(name, value);
            form.append("file", new Blob([bytes]), metadata.filename);
            return answer(
              await api.app.request("/v1/artefacts/upload", {
                method: "POST",
                headers: {
                  authorization: `Bearer ${api.human}`,
                  "x-nech-workspace-id": f.ws,
                },
                body: form,
              }),
            );
          }
          case "link":
            return answer(
              await api.put(
                await api.secret(ai.token, { filename: metadata.filename }),
                bytes,
              ),
            );
          case "direct": {
            const started = await api.send("/v1/artefacts/uploads", {
              ...metadata,
              sizeBytes: bytes.length,
              mimeType: "image/tiff",
            });
            expect(started.status).toBe(201);
            return answer(await api.put(field(started.body, "secret"), bytes));
          }
          default: {
            const unexpected: never = door;
            return unexpected;
          }
        }
      };
      for (const [bytes, message] of [
        [tiff(true), FOUND],
        [compressed, UNREADABLE],
      ] as const) {
        const result = await upload(bytes);
        if (door === "MCP") {
          expect(result.status).toBe(200);
          const error = record(result.body.result);
          expect(error.isError).toBe(true);
          expect(JSON.stringify(error.content)).toContain(message);
        } else if (door === "tRPC") {
          expect(result.status).toBe(400);
          expect(result.body.error).toMatchObject({ message });
        } else {
          expect(result.status).toBe(400);
          expect(result.body.error).toMatchObject({
            code: "INVALID_INPUT",
            message,
          });
        }
        expect(api.objects()).toEqual([]);
        const versions =
          await f.admin`select id from public.artefact_versions where workspace_id=${f.ws}`;
        expect(versions).toHaveLength(0);
      }
      const photo = tiff(false, false);
      const accepted = await upload(photo);
      expect(accepted.status).toBe(
        door === "MCP" || door === "tRPC" ? 200 : 201,
      );
      if (door === "MCP")
        expect(record(accepted.body.result).isError).not.toBe(true);
      const keys = api.objects();
      expect(keys).toHaveLength(1);
      expect(await api.objectBytes(keys[0] ?? "")).toEqual(Buffer.from(photo));
    }));
}
