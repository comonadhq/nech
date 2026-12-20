import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CimdMetadataPort } from "@nech/application";
import { Effect } from "effect";
import { makeCimdMetadataLayer } from "../src/cimd-fetcher";
import { runPinnedDelivery } from "../src/egress";

function createTestTlsCert(dir: string): {
  readonly key: Buffer;
  readonly cert: Buffer;
} {
  writeFileSync(
    join(dir, "tls.cnf"),
    "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost\nbasicConstraints=CA:true\n",
  );
  const cert = Bun.spawnSync(
    [
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-config",
      "tls.cnf",
      "-keyout",
      "tls.key",
      "-out",
      "tls.crt",
    ],
    { cwd: dir, stdout: "pipe", stderr: "pipe" },
  );
  if (cert.exitCode !== 0) {
    throw new Error(cert.stderr.toString());
  }
  return {
    key: readFileSync(join(dir, "tls.key")),
    cert: readFileSync(join(dir, "tls.crt")),
  };
}

describe("CIMD pinned HTTPS fetcher and SSRF controls", () => {
  test("[control:cimd-ssrf-and-url] [control:cimd-document-and-cache] pinned TLS fetch handles 200, opt-in conditional 304, refuses unsolicited 304, 3xx redirects, >16 KiB bodies, non-JSON, and stalls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-cimd-tls-"));
    try {
      const { key, cert } = createTestTlsCert(dir);
      type ServerMode =
        | {
            readonly kind: "response";
            readonly status: number;
            readonly headers?: Readonly<Record<string, string>>;
            readonly body: string;
            readonly chunked?: boolean;
          }
        | { readonly kind: "stall" };
      let mode: ServerMode = {
        kind: "response",
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
        body: "{}",
      };
      const seenRequests: {
        readonly url: string | undefined;
        readonly accept: string | undefined;
        readonly ifNoneMatch: string | undefined;
        readonly ifModifiedSince: string | undefined;
      }[] = [];

      const server = createServer({ key, cert }, (req, res) => {
        seenRequests.push({
          url: req.url,
          accept:
            typeof req.headers.accept === "string"
              ? req.headers.accept
              : undefined,
          ifNoneMatch:
            typeof req.headers["if-none-match"] === "string"
              ? req.headers["if-none-match"]
              : undefined,
          ifModifiedSince:
            typeof req.headers["if-modified-since"] === "string"
              ? req.headers["if-modified-since"]
              : undefined,
        });
        if (mode.kind === "stall") {
          return;
        }
        if (mode.chunked) {
          res.writeHead(mode.status, {
            ...mode.headers,
            "transfer-encoding": "chunked",
          });
          res.write(mode.body.slice(0, 8192));
          res.write(mode.body.slice(8192));
          res.end();
          return;
        }
        res.writeHead(mode.status, mode.headers);
        res.end(mode.body);
      });

      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });

      try {
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          throw new Error("expected numeric test server port");
        }
        const live = makeCimdMetadataLayer({
          loopback: { port: addr.port, ca: cert },
          socketTimeoutMs: 250,
          totalTimeoutMs: 400,
        });
        const clientIdUri = "https://agent.acme.dev/oauth/client.json";
        const fetchDoc = (input: {
          readonly allowNotModified: boolean;
          readonly ifNoneMatch: string | null;
          readonly ifModifiedSince: string | null;
        }) =>
          Effect.runPromise(
            Effect.gen(function* () {
              const port = yield* CimdMetadataPort;
              return yield* port.fetchDocument({
                clientIdUri,
                ...input,
              });
            }).pipe(Effect.provide(live)),
          );

        const validDoc = {
          client_id: clientIdUri,
          client_name: "Acme CIMD",
          redirect_uris: ["https://agent.acme.dev/callback"],
          token_endpoint_auth_method: "none",
        };
        const exactMaxBody = JSON.stringify(validDoc).padEnd(16_384, " ");
        mode = {
          kind: "response",
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "max-age=600",
            etag: '"cimd-v1"',
            "last-modified": "Sun, 20 Dec 2026 11:00:00 GMT",
          },
          body: exactMaxBody,
        };
        const okRes = await fetchDoc({
          allowNotModified: false,
          ifNoneMatch: null,
          ifModifiedSince: null,
        });
        expect(okRes.kind).toBe("document");
        if (okRes.kind === "document") {
          expect(okRes.document).toEqual(validDoc);
          expect(okRes.headers["cache-control"]).toBe("max-age=600");
          expect(okRes.headers.etag).toBe('"cimd-v1"');
          expect(okRes.headers["last-modified"]).toBe(
            "Sun, 20 Dec 2026 11:00:00 GMT",
          );
        }

        mode = {
          kind: "response",
          status: 200,
          headers: {
            "content-type": "application/json",
            "content-length": "16385",
          },
          body: `${exactMaxBody} `,
        };
        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "too_large" });

        mode = {
          kind: "response",
          status: 200,
          headers: { "content-type": "application/json" },
          body: `${exactMaxBody} `,
          chunked: true,
        };
        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "too_large" });

        mode = {
          kind: "response",
          status: 304,
          headers: {
            "cache-control": "max-age=900",
            etag: '"cimd-v2"',
          },
          body: "",
        };
        const cond304 = await fetchDoc({
          allowNotModified: true,
          ifNoneMatch: '"cimd-v1"',
          ifModifiedSince: "Sun, 20 Dec 2026 11:00:00 GMT",
        });
        expect(cond304.kind).toBe("not_modified");
        if (cond304.kind === "not_modified") {
          expect(cond304.headers["cache-control"]).toBe("max-age=900");
          expect(cond304.headers.etag).toBe('"cimd-v2"');
        }
        const condSeen = seenRequests.at(-1);
        expect(condSeen?.ifNoneMatch).toBe('"cimd-v1"');
        expect(condSeen?.ifModifiedSince).toBe("Sun, 20 Dec 2026 11:00:00 GMT");

        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: '"cimd-v1"',
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "redirect" });

        expect(
          await fetchDoc({
            allowNotModified: true,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "redirect" });

        const defaultEgress304 = await runPinnedDelivery(
          `https://localhost:${addr.port}/oauth/client.json`,
          { method: "GET", headers: { "if-none-match": '"cimd-v1"' } },
          {
            allowLoopback: true,
            ca: cert,
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
          },
        );
        expect(defaultEgress304.ok).toBe(false);
        if (!defaultEgress304.ok) {
          expect(defaultEgress304.error._tag).toBe("RedirectRefused");
        }

        for (const redirectStatus of [301, 302, 303, 307, 308]) {
          mode = {
            kind: "response",
            status: redirectStatus,
            headers: { location: "https://evil.acme.dev/client.json" },
            body: "",
          };
          expect(
            await fetchDoc({
              allowNotModified: true,
              ifNoneMatch: '"cimd-v1"',
              ifModifiedSince: null,
            }),
          ).toEqual({ kind: "unavailable", reason: "redirect" });
        }

        mode = {
          kind: "response",
          status: 200,
          headers: { "content-type": "text/html" },
          body: JSON.stringify(validDoc),
        };
        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "content_type" });

        mode = {
          kind: "response",
          status: 200,
          headers: { "content-type": "application/json" },
          body: "{not-json",
        };
        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "json" });

        mode = {
          kind: "response",
          status: 500,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(validDoc),
        };
        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "status" });

        mode = { kind: "stall" };
        expect(
          await fetchDoc({
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          }),
        ).toEqual({ kind: "unavailable", reason: "timeout" });
      } finally {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("[control:cimd-ssrf-and-url] production path rejects invalid URLs before DNS and blocks private, loopback, link-local, metadata, and mixed rebind IPs", async () => {
    let lookupCalls = 0;
    const rejectingLayer = makeCimdMetadataLayer({
      lookup: async () => {
        lookupCalls += 1;
        return [{ address: "169.254.169.254", family: 4 }];
      },
    });

    for (const badUrl of [
      "http://agent.acme.dev/client.json",
      "https://agent.acme.dev",
      "https://agent.acme.dev/",
      "https://agent.acme.dev/client.json?x=1",
      "https://agent.acme.dev/client.json#frag",
      "https://agent.acme.dev/a/../b",
      "https://agent.acme.dev:443/client.json",
      "https://127.0.0.1/client.json",
      "https://[::1]/client.json",
      "https://service.local/client.json",
      "https://metadata.internal/client.json",
    ]) {
      const res = await Effect.runPromise(
        Effect.gen(function* () {
          const port = yield* CimdMetadataPort;
          return yield* port.fetchDocument({
            clientIdUri: badUrl,
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          });
        }).pipe(Effect.provide(rejectingLayer)),
      );
      expect(res).toEqual({ kind: "unavailable", reason: "invalid_url" });
    }
    expect(lookupCalls).toBe(0);

    const blockedDnsMatrix: readonly (readonly {
      readonly address: string;
      readonly family: number;
    }[])[] = [
      [{ address: "127.0.0.1", family: 4 }],
      [{ address: "10.0.0.1", family: 4 }],
      [{ address: "169.254.169.254", family: 4 }],
      [{ address: "172.16.0.1", family: 4 }],
      [{ address: "192.168.1.1", family: 4 }],
      [{ address: "::1", family: 6 }],
      [{ address: "fe80::1", family: 6 }],
      [{ address: "fc00::1", family: 6 }],
      [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ],
    ];

    for (const records of blockedDnsMatrix) {
      const layer = makeCimdMetadataLayer({
        lookup: async () => records,
      });
      const res = await Effect.runPromise(
        Effect.gen(function* () {
          const port = yield* CimdMetadataPort;
          return yield* port.fetchDocument({
            clientIdUri: "https://agent.acme.dev/oauth/client.json",
            allowNotModified: false,
            ifNoneMatch: null,
            ifModifiedSince: null,
          });
        }).pipe(Effect.provide(layer)),
      );
      expect(res).toEqual({ kind: "unavailable", reason: "network" });
    }
  });
});
