import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DestinationResolver } from "@nech/application";
import {
  authenticateHumanJwt,
  formatSigningSecret,
  generateParticipantToken,
  parseWorkspaceId,
} from "@nech/auth";
import {
  createConnection,
  createPgCredentialLookupStore,
  createRlsDb,
  getWorkspaceConnection,
  type RlsDb,
} from "@nech/db";
import { parseDestinationUrl } from "@nech/domain";
import { Cause, Effect, Exit } from "effect";
import postgres from "postgres";
import {
  deliverToStoredDestination,
  makeDestinationResolverLayer,
  resolveDestination,
  resolveEgressPolicyFromEnv,
  sendPinned,
} from "../src/egress";
import {
  REDACTED,
  redactDestinationUrl,
  redactSecrets,
  redactUnknown,
} from "../src/redaction";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "../../db/tests/test-env";

interface CertBundle {
  readonly dir: string;
  readonly caCertPem: string;
  readonly goodCertPem: string;
  readonly goodKeyPem: string;
  readonly wrongHostCertPem: string;
  readonly wrongHostKeyPem: string;
}

function runOpenssl(args: readonly string[], cwd: string): void {
  const proc = Bun.spawnSync(["openssl", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `openssl ${args.join(" ")} failed: ${proc.stderr.toString("utf8")}`,
    );
  }
}

function createLocalTlsCertBundle(): CertBundle {
  const dir = mkdtempSync(join(tmpdir(), "nech-egress-tls-"));

  runOpenssl(
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      "ca.key",
      "-out",
      "ca.crt",
      "-days",
      "1",
      "-subj",
      "/CN=Nech Test Egress CA",
    ],
    dir,
  );

  const issueLeaf = (prefix: string, san: string): void => {
    writeFileSync(
      join(dir, `${prefix}.ext`),
      `subjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`,
      "utf8",
    );
    runOpenssl(
      [
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        `${prefix}.key`,
        "-out",
        `${prefix}.csr`,
        "-subj",
        `/CN=${prefix}.test`,
      ],
      dir,
    );
    runOpenssl(
      [
        "x509",
        "-req",
        "-in",
        `${prefix}.csr`,
        "-CA",
        "ca.crt",
        "-CAkey",
        "ca.key",
        "-CAcreateserial",
        "-out",
        `${prefix}.crt`,
        "-days",
        "1",
        "-extfile",
        `${prefix}.ext`,
      ],
      dir,
    );
  };

  issueLeaf("good", "DNS:localhost");
  issueLeaf("wrong", "DNS:wrong-host.acme.com");

  return {
    dir,
    caCertPem: readFileSync(join(dir, "ca.crt"), "utf8"),
    goodCertPem: readFileSync(join(dir, "good.crt"), "utf8"),
    goodKeyPem: readFileSync(join(dir, "good.key"), "utf8"),
    wrongHostCertPem: readFileSync(join(dir, "wrong.crt"), "utf8"),
    wrongHostKeyPem: readFileSync(join(dir, "wrong.key"), "utf8"),
  };
}

function startTlsServer(
  cert: string,
  key: string,
): Promise<{
  readonly server: https.Server;
  readonly port: number;
  readonly close: () => Promise<void>;
}> {
  return new Promise((resolvePromise, reject) => {
    const server = https.createServer({ cert, key }, (req, res) => {
      const urlPath = req.url ?? "/";
      if (urlPath === "/ok") {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const sni =
            "servername" in req.socket &&
            typeof req.socket.servername === "string"
              ? req.socket.servername
              : null;
          const contentLengthCount = req.rawHeaders.filter(
            (entry, idx) =>
              idx % 2 === 0 && entry.toLowerCase() === "content-length",
          ).length;
          const payload = JSON.stringify({
            host: req.headers.host ?? null,
            sni,
            body: Buffer.concat(chunks).toString("utf8"),
            ...(contentLengthCount > 1 ? { contentLengthCount } : {}),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(payload);
        });
        return;
      }
      if (urlPath === "/redirect") {
        res.writeHead(302, {
          location: "https://169.254.169.254/latest/meta-data/",
        });
        res.end("redirect");
        return;
      }
      if (urlPath === "/too-large-header") {
        const huge = Buffer.alloc(70_000, "x");
        res.writeHead(200, {
          "content-type": "text/plain",
          "content-length": String(huge.length),
        });
        res.end(huge);
        return;
      }
      if (urlPath === "/too-large-stream") {
        res.writeHead(200, { "content-type": "text/plain" });
        for (let i = 0; i < 10; i += 1) {
          res.write(Buffer.alloc(8_192, "y"));
        }
        res.end();
        return;
      }
      if (urlPath === "/slow") {
        setTimeout(() => {
          if (!res.destroyed) {
            res.writeHead(200);
            res.end("late");
          }
        }, 500);
        return;
      }
      if (urlPath === "/truncate") {
        res.writeHead(200, {
          "content-type": "text/plain",
          "transfer-encoding": "chunked",
        });
        res.write("partial");
        setTimeout(() => {
          req.socket.end();
        }, 20);
        return;
      }
      if (urlPath === "/trickle") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.write("a");
        const timer = setInterval(() => {
          if (res.destroyed) {
            clearInterval(timer);
            return;
          }
          res.write("b");
        }, 40);
        res.on("close", () => clearInterval(timer));
        return;
      }
      if (req.url === "/head-large" && req.method === "HEAD") {
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": "1048576",
        });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("failed to bind local TLS server"));
        return;
      }
      resolvePromise({
        server,
        port: address.port,
        close: () =>
          new Promise<void>((closeDone) => {
            server.close(() => closeDone());
          }),
      });
    });
  });
}

describe("packages/runtime SSRF-safe single-resolve IP-pinned HTTPS egress and secret redaction", () => {
  let certs: CertBundle;
  let goodServer: Awaited<ReturnType<typeof startTlsServer>>;
  let wrongServer: Awaited<ReturnType<typeof startTlsServer>>;

  beforeAll(async () => {
    certs = createLocalTlsCertBundle();
    goodServer = await startTlsServer(certs.goodCertPem, certs.goodKeyPem);
    wrongServer = await startTlsServer(
      certs.wrongHostCertPem,
      certs.wrongHostKeyPem,
    );
  });

  afterAll(async () => {
    await goodServer.close();
    await wrongServer.close();
    rmSync(certs.dir, { recursive: true, force: true });
  });

  test("[control:b08-egress-dns] enforces <=16 DNS answers, all-IP checking, timeouts, and strict NODE_ENV=test loopback gating", async () => {
    expect(resolveEgressPolicyFromEnv({})).toEqual({
      ok: true,
      value: { allowLoopback: false },
    });
    expect(
      resolveEgressPolicyFromEnv({
        NODE_ENV: "test",
        NECH_EGRESS_ALLOW_LOOPBACK: "1",
      }),
    ).toEqual({ ok: true, value: { allowLoopback: true } });

    expect(
      resolveEgressPolicyFromEnv({ NECH_EGRESS_ALLOW_LOOPBACK: "1" }).ok,
    ).toBe(false);
    expect(
      resolveEgressPolicyFromEnv({
        NODE_ENV: "development",
        NECH_EGRESS_ALLOW_LOOPBACK: "1",
      }).ok,
    ).toBe(false);
    expect(
      resolveEgressPolicyFromEnv({
        NODE_ENV: "production",
        NECH_EGRESS_ALLOW_LOOPBACK: "1",
      }).ok,
    ).toBe(false);

    const pubDest = parseDestinationUrl("https://hooks.acme.com/v1/events");
    expect(pubDest.ok).toBe(true);
    if (!pubDest.ok) return;

    const okSingle = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        lookup: async () => [
          { address: "1.1.1.1", family: 4 },
          { address: "2606:4700:4700::1111", family: 6 },
        ],
      }),
    );
    expect(Exit.isSuccess(okSingle)).toBe(true);
    if (Exit.isSuccess(okSingle)) {
      expect(okSingle.value.pinnedIp).toBe("1.1.1.1");
      expect(okSingle.value.resolvedIps).toEqual([
        "1.1.1.1",
        "2606:4700:4700:0:0:0:0:1111",
      ]);
    }

    const mixedPrivate = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        lookup: async () => [
          { address: "1.1.1.1", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ],
      }),
    );
    expect(Exit.isFailure(mixedPrivate)).toBe(true);

    const mixedPrivateV6 = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        lookup: async () => [
          { address: "1.1.1.1", family: 4 },
          { address: "fe80::1", family: 6 },
        ],
      }),
    );
    expect(Exit.isFailure(mixedPrivateV6)).toBe(true);

    const tooManyIps = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        lookup: async () =>
          Array.from({ length: 17 }, (_, i) => ({
            address: `1.1.1.${i + 1}`,
            family: 4,
          })),
      }),
    );
    expect(Exit.isFailure(tooManyIps)).toBe(true);
    if (Exit.isFailure(tooManyIps)) {
      const fail = Cause.findFail(tooManyIps.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "DestinationRejected",
      );
    }

    const emptyDns = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        lookup: async () => [],
      }),
    );
    expect(Exit.isFailure(emptyDns)).toBe(true);
    if (Exit.isFailure(emptyDns)) {
      const fail = Cause.findFail(emptyDns.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "EgressDnsError",
      );
      if (
        fail._tag === "Success" &&
        fail.success.error._tag === "EgressDnsError"
      ) {
        expect(fail.success.error.phase).toBe("empty");
      }
    }

    const lookupFailDns = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        lookup: async () => {
          throw new Error("ENOTFOUND");
        },
      }),
    );
    expect(Exit.isFailure(lookupFailDns)).toBe(true);
    if (Exit.isFailure(lookupFailDns)) {
      const fail = Cause.findFail(lookupFailDns.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "EgressDnsError",
      );
      if (
        fail._tag === "Success" &&
        fail.success.error._tag === "EgressDnsError"
      ) {
        expect(fail.success.error.phase).toBe("lookup");
      }
    }

    const slowDns = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        timeoutMs: 30,
        lookup: () =>
          new Promise((resolveLookup) => {
            setTimeout(
              () => resolveLookup([{ address: "1.1.1.1", family: 4 }]),
              250,
            );
          }),
      }),
    );
    expect(Exit.isFailure(slowDns)).toBe(true);
    if (Exit.isFailure(slowDns)) {
      const fail = Cause.findFail(slowDns.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "EgressDnsError",
      );
      if (
        fail._tag === "Success" &&
        fail.success.error._tag === "EgressDnsError"
      ) {
        expect(fail.success.error.phase).toBe("timeout");
      }
    }

    const mappedDns = await Effect.runPromiseExit(
      Effect.flatMap(DestinationResolver, (resolver) =>
        resolver.resolveDestination(pubDest.value),
      ).pipe(
        Effect.provide(
          makeDestinationResolverLayer({
            lookup: async () => [],
          }),
        ),
      ),
    );
    expect(Exit.isFailure(mappedDns)).toBe(true);
    if (Exit.isFailure(mappedDns)) {
      const fail = Cause.findFail(mappedDns.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "DestinationRejected",
      );
      if (
        fail._tag === "Success" &&
        fail.success.error._tag === "DestinationRejected"
      ) {
        expect(fail.success.error.reason).toBe("address");
      }
    }

    const nonLocalhostLoopback = await Effect.runPromiseExit(
      resolveDestination(pubDest.value, {
        allowLoopback: true,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    );
    expect(Exit.isFailure(nonLocalhostLoopback)).toBe(true);
  });

  test("[control:outbound-destination-guard] [control:egress-pinning] [control:b08-egress-transport] [control:b08-egress-tls] [control:b08-egress-bounds] proves IP-pinned node:https, SNI/CA validation, proxy bypass immunity, redirect refusal, and 64 KiB cap on Bun and Node", async () => {
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    const prevHttpProxy = process.env.HTTP_PROXY;
    const prevTlsReject = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.HTTPS_PROXY = "http://127.0.0.1:1";
    process.env.HTTP_PROXY = "http://127.0.0.1:1";
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

    try {
      const okUrl = parseDestinationUrl(
        `https://localhost:${goodServer.port}/ok`,
        { allowLoopback: true },
      );
      expect(okUrl.ok).toBe(true);
      if (!okUrl.ok) return;

      const pinned = await Effect.runPromise(
        resolveDestination(okUrl.value, {
          allowLoopback: true,
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
      );
      const okRes = await Effect.runPromise(
        sendPinned(
          pinned,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "CONTENT-LENGTH": String(Buffer.byteLength('{"ping":true}')),
              host: "spoofed.evil.com",
            },
            body: '{"ping":true}',
          },
          { ca: certs.caCertPem },
        ),
      );
      expect(okRes.status).toBe(200);
      const echoed: unknown = JSON.parse(okRes.body.toString("utf8"));
      expect(echoed).toEqual({
        host: `localhost:${goodServer.port}`,
        sni: "localhost",
        body: '{"ping":true}',
      });

      const untrustedExit = await Effect.runPromiseExit(
        sendPinned(pinned, { method: "GET" }),
      );
      expect(Exit.isFailure(untrustedExit)).toBe(true);

      const unservedPin = await Effect.runPromise(
        resolveDestination(okUrl.value, {
          allowLoopback: true,
          lookup: async () => [{ address: "::1", family: 6 }],
        }),
      );
      const unservedPinExit = await Effect.runPromiseExit(
        sendPinned(unservedPin, { method: "GET" }, { ca: certs.caCertPem }),
      );
      expect(Exit.isFailure(unservedPinExit)).toBe(true);
      if (Exit.isFailure(unservedPinExit)) {
        expect(String(unservedPinExit.cause)).toContain("EgressTransportError");
      }

      const wrongSniUrl = parseDestinationUrl(
        `https://localhost:${wrongServer.port}/ok`,
        { allowLoopback: true },
      );
      expect(wrongSniUrl.ok).toBe(true);
      if (!wrongSniUrl.ok) return;
      const wrongPinned = await Effect.runPromise(
        resolveDestination(wrongSniUrl.value, {
          allowLoopback: true,
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
      );
      const wrongSniExit = await Effect.runPromiseExit(
        sendPinned(wrongPinned, { method: "GET" }, { ca: certs.caCertPem }),
      );
      expect(Exit.isFailure(wrongSniExit)).toBe(true);

      const redirectUrl = parseDestinationUrl(
        `https://localhost:${goodServer.port}/redirect`,
        { allowLoopback: true },
      );
      expect(redirectUrl.ok).toBe(true);
      if (!redirectUrl.ok) return;
      const redirectExit = await Effect.runPromiseExit(
        resolveDestination(redirectUrl.value, {
          allowLoopback: true,
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }).pipe(
          Effect.flatMap((p) =>
            sendPinned(p, { method: "GET" }, { ca: certs.caCertPem }),
          ),
        ),
      );
      expect(Exit.isFailure(redirectExit)).toBe(true);
      if (Exit.isFailure(redirectExit)) {
        expect(String(redirectExit.cause)).toContain("RedirectRefused");
      }

      const tooLargeHeaderExit = await Effect.runPromiseExit(
        deliverToStoredDestination(
          `https://localhost:${goodServer.port}/too-large-header`,
          { method: "GET" },
          {
            allowLoopback: true,
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            ca: certs.caCertPem,
          },
        ),
      );
      expect(Exit.isFailure(tooLargeHeaderExit)).toBe(true);
      if (Exit.isFailure(tooLargeHeaderExit)) {
        expect(String(tooLargeHeaderExit.cause)).toContain(
          "ResponseBodyTooLarge",
        );
      }

      const tooLargeStreamExit = await Effect.runPromiseExit(
        deliverToStoredDestination(
          `https://localhost:${goodServer.port}/too-large-stream`,
          { method: "GET" },
          {
            allowLoopback: true,
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            ca: certs.caCertPem,
          },
        ),
      );
      expect(Exit.isFailure(tooLargeStreamExit)).toBe(true);
      if (Exit.isFailure(tooLargeStreamExit)) {
        expect(String(tooLargeStreamExit.cause)).toContain(
          "ResponseBodyTooLarge",
        );
      }

      const slowExit = await Effect.runPromiseExit(
        deliverToStoredDestination(
          `https://localhost:${goodServer.port}/slow`,
          { method: "GET" },
          {
            allowLoopback: true,
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            ca: certs.caCertPem,
            socketTimeoutMs: 60,
            totalTimeoutMs: 1_000,
          },
        ),
      );
      expect(Exit.isFailure(slowExit)).toBe(true);
      if (Exit.isFailure(slowExit)) {
        expect(String(slowExit.cause)).toContain("EgressTimeout");
      }

      const truncDest = parseDestinationUrl(
        `https://localhost:${goodServer.port}/truncate`,
        { allowLoopback: true },
      );
      expect(truncDest.ok).toBe(true);
      if (!truncDest.ok) return;
      const truncPinned = await Effect.runPromise(
        resolveDestination(truncDest.value, {
          allowLoopback: true,
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
      );
      const truncExit = await Promise.race([
        Effect.runPromiseExit(
          sendPinned(
            truncPinned,
            { method: "GET" },
            { ca: certs.caCertPem, socketTimeoutMs: 500, totalTimeoutMs: 1000 },
          ),
        ),
        Bun.sleep(1500).then(() => "hung" as const),
      ]);
      expect(truncExit).not.toBe("hung");
      if (truncExit !== "hung") {
        expect(Exit.isFailure(truncExit)).toBe(true);
        if (Exit.isFailure(truncExit)) {
          expect(String(truncExit.cause)).toContain("EgressTransportError");
        }
      }

      const trickleDest = parseDestinationUrl(
        `https://localhost:${goodServer.port}/trickle`,
        { allowLoopback: true },
      );
      expect(trickleDest.ok).toBe(true);
      if (!trickleDest.ok) return;
      const tricklePinned = await Effect.runPromise(
        resolveDestination(trickleDest.value, {
          allowLoopback: true,
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
      );
      const trickleExit = await Promise.race([
        Effect.runPromiseExit(
          sendPinned(
            tricklePinned,
            { method: "GET" },
            {
              ca: certs.caCertPem,
              socketTimeoutMs: 5000,
              totalTimeoutMs: 120,
            },
          ),
        ),
        Bun.sleep(1000).then(() => "hung" as const),
      ]);
      expect(trickleExit).not.toBe("hung");
      if (trickleExit !== "hung") {
        expect(Exit.isFailure(trickleExit)).toBe(true);
        if (Exit.isFailure(trickleExit)) {
          expect(String(trickleExit.cause)).toContain("EgressTimeout");
        }
      }

      const nodeWorkDir = mkdtempSync(join(tmpdir(), "nech-egress-node-"));
      try {
        const egressEntry = resolve(import.meta.dir, "..", "src", "egress.ts");
        const bundle = await Bun.build({
          entrypoints: [egressEntry],
          outdir: join(nodeWorkDir, "out"),
          target: "node",
          format: "esm",
        });
        expect(bundle.success).toBe(true);

        const runnerPath = join(nodeWorkDir, "out", "verify-egress-node.mjs");
        writeFileSync(
          runnerPath,
          [
            'import { readFileSync } from "node:fs";',
            'import { runPinnedDelivery } from "./egress.js";',
            "const ca = readFileSync(process.env.TEST_CA_PATH ?? '', 'utf8');",
            "const lookup = async () => [{ address: '127.0.0.1', family: 4 }];",
            "const unservedLookup = async () => [{ address: '::1', family: 6 }];",
            "const okRes = await runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/ok`, { method: 'POST', body: 'node-ok' }, { allowLoopback: true, lookup, ca });",
            "const unservedPinRes = await runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/ok`, { method: 'GET' }, { allowLoopback: true, lookup: unservedLookup, ca });",
            "const wrongRes = await runPinnedDelivery(`https://localhost:${process.env.WRONG_PORT}/ok`, { method: 'GET' }, { allowLoopback: true, lookup, ca });",
            "const untrustedRes = await runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/ok`, { method: 'GET' }, { allowLoopback: true, lookup });",
            "const redirectRes = await runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/redirect`, { method: 'GET' }, { allowLoopback: true, lookup, ca });",
            "const capRes = await runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/too-large-stream`, { method: 'GET' }, { allowLoopback: true, lookup, ca });",
            "const truncRes = await Promise.race([runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/truncate`, { method: 'GET' }, { allowLoopback: true, lookup, ca, socketTimeoutMs: 500, totalTimeoutMs: 1000 }), new Promise((r) => setTimeout(() => r({ ok: false, error: { _tag: 'HUNG' } }), 1500).unref())]);",
            "const trickleRes = await Promise.race([runPinnedDelivery(`https://localhost:${process.env.GOOD_PORT}/trickle`, { method: 'GET' }, { allowLoopback: true, lookup, ca, socketTimeoutMs: 5000, totalTimeoutMs: 120 }), new Promise((r) => setTimeout(() => r({ ok: false, error: { _tag: 'HUNG' } }), 1000).unref())]);",
            "console.log(JSON.stringify({",
            "  nodeVersion: process.versions.node,",
            "  okStatus: okRes.ok ? okRes.value.status : -1,",
            "  okBody: okRes.ok ? JSON.parse(okRes.value.body.toString('utf8')) : null,",
            "  unservedPinFailed: !unservedPinRes.ok && unservedPinRes.error._tag === 'EgressTransportError',",
            "  wrongFailed: !wrongRes.ok,",
            "  untrustedFailed: !untrustedRes.ok,",
            "  redirectRefused: !redirectRes.ok && redirectRes.error._tag === 'RedirectRefused',",
            "  bodyCapped: !capRes.ok && capRes.error._tag === 'ResponseBodyTooLarge',",
            "  truncFailed: !truncRes.ok && truncRes.error._tag === 'EgressTransportError',",
            "  trickleTimedOut: !trickleRes.ok && trickleRes.error._tag === 'EgressTimeout',",
            "}));",
          ].join("\n"),
          "utf8",
        );

        const nodeBin = process.env.NECH_TEST_NODE_BIN ?? "node";
        const proc = Bun.spawn([nodeBin, runnerPath], {
          env: {
            ...process.env,
            TEST_CA_PATH: join(certs.dir, "ca.crt"),
            GOOD_PORT: String(goodServer.port),
            WRONG_PORT: String(wrongServer.port),
            HTTPS_PROXY: "http://127.0.0.1:1",
            HTTP_PROXY: "http://127.0.0.1:1",
            NODE_TLS_REJECT_UNAUTHORIZED: "0",
          },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [exitCode, stdoutText] = await Promise.all([
          proc.exited,
          new Response(proc.stdout).text(),
        ]);
        expect(exitCode).toBe(0);
        const nodeResult: unknown = JSON.parse(stdoutText);
        expect(nodeResult).toMatchObject({
          okStatus: 200,
          okBody: {
            host: `localhost:${goodServer.port}`,
            sni: "localhost",
            body: "node-ok",
          },
          unservedPinFailed: true,
          wrongFailed: true,
          untrustedFailed: true,
          redirectRefused: true,
          bodyCapped: true,
          truncFailed: true,
          trickleTimedOut: true,
        });
      } finally {
        rmSync(nodeWorkDir, { recursive: true, force: true });
      }
    } finally {
      if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevHttpsProxy;
      if (prevHttpProxy === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = prevHttpProxy;
      if (prevTlsReject === undefined) {
        delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      } else {
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = prevTlsReject;
      }
    }
  });

  test("[control:b08-egress-entry] reads stored connection destination_url from PostgreSQL and delivers through resolveDestination and sendPinned", async () => {
    const admin = postgres(ADMIN_URL, { max: 2, onnotice: () => {} });
    const rlsDb: RlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    try {
      const wsIdParsed = parseWorkspaceId(randomUUID());
      expect(wsIdParsed.ok).toBe(true);
      if (!wsIdParsed.ok) return;
      const wsId = wsIdParsed.value;
      const ownerUserId = randomUUID();
      const ownerPartId = randomUUID();

      await admin`
        insert into public.workspaces (id, slug, name)
        values (${wsId}::uuid, ${`b08-egress-${wsId.slice(0, 8)}`}, 'Egress Entry WS')
      `;
      await admin`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Egress Owner')
      `;

      const auth = await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        createPgCredentialLookupStore(rlsDb),
        signHumanTestJwt(ownerUserId),
        wsId,
      );
      expect(auth.ok).toBe(true);
      if (!auth.ok) return;

      const destUrl = `https://localhost:${goodServer.port}/ok`;
      const created = await createConnection(rlsDb, auth.value, {
        participant: {
          mode: "create",
          displayName: "Stored Egress Target",
          participantKind: "agent",
        },
        transport: "webhook",
        provider: "chatgpt",
        destinationUrl: destUrl,
        destinationHost: "localhost",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const loaded = await getWorkspaceConnection(
        rlsDb,
        auth.value,
        created.value.connectionId,
      );
      expect(loaded.ok).toBe(true);
      if (!loaded.ok || loaded.value.destinationUrl === null) return;

      const delivered = await Effect.runPromise(
        deliverToStoredDestination(
          loaded.value.destinationUrl,
          { method: "POST", body: "stored-db-destination" },
          {
            allowLoopback: true,
            lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            ca: certs.caCertPem,
          },
        ),
      );
      expect(delivered.status).toBe(200);
      expect(JSON.parse(delivered.body.toString("utf8"))).toEqual({
        host: `localhost:${goodServer.port}`,
        sni: "localhost",
        body: "stored-db-destination",
      });
    } finally {
      await rlsDb.close();
      await admin.end({ timeout: 5 });
    }
  });

  test("[control:b08-secret-exposure] redacts whsec_ base64 values, NECH_SECRET_KEYS rings, compound secret keys, nech_pat_ tokens, and capability URLs", () => {
    const whsecWithSpecials = `whsec_${Buffer.from("0123456789abcdef+/??").toString("base64")}`;
    const generatedWhsec = formatSigningSecret(randomBytes(32));
    const k1 = randomBytes(32).toString("base64");
    const k2 = randomBytes(32).toString("base64");
    const pat = generateParticipantToken().rawToken;

    const logLine = [
      `env NECH_SECRET_KEYS=k1:${k1},k2:${k2}`,
      `signing_secret=${whsecWithSpecials}`,
      `raw=${generatedWhsec}`,
      `token=${pat}`,
      `url=https://hooks.acme.com/v1/hook?token=cap_tok_12345&cap=cap_secret_67890`,
    ].join(" ");

    const sanitized = redactSecrets(logLine);
    expect(sanitized).not.toContain(k1);
    expect(sanitized).not.toContain(k2);
    expect(sanitized).not.toContain(whsecWithSpecials.slice(6));
    expect(sanitized).not.toContain(generatedWhsec.slice(6));
    expect(sanitized).not.toContain(pat);
    expect(sanitized).not.toContain("cap_tok_12345");
    expect(sanitized).not.toContain("cap_secret_67890");
    expect(sanitized).not.toContain("==");

    expect(
      redactSecrets("sig v1,YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY= ok"),
    ).toBe(`sig ${REDACTED} ok`);
    expect(redactSecrets("pat nech_pat_abcdef123456- ok")).toBe(
      `pat ${REDACTED} ok`,
    );

    expect(
      redactDestinationUrl(
        "https://hooks.acme.com/secret-cap-path/abc?token=secret",
      ),
    ).toBe(`https://hooks.acme.com/${REDACTED}`);

    const structured = redactUnknown({
      signingSecret: generatedWhsec,
      rawToken: pat,
      nested: { note: `NECH_SECRET_KEYS=k1:${k1}` },
    });
    expect(JSON.stringify(structured)).not.toContain(k1);
    expect(JSON.stringify(structured)).not.toContain(generatedWhsec);
    expect(JSON.stringify(structured)).not.toContain(pat);

    const redosStart = performance.now();
    const redosOut = redactSecrets("secret-".repeat(800));
    const redosElapsedMs = performance.now() - redosStart;
    expect(redosOut).toBe("secret-".repeat(800));
    expect(redosElapsedMs).toBeLessThan(100);

    const jsonSecretLog = JSON.stringify({
      NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      secret: "json_raw_secret_98765",
      nested: { note: `NECH_SECRET_KEYS=k1:${k1}` },
    });
    const redactedJson = redactSecrets(jsonSecretLog);
    expect(redactedJson).not.toContain(k1);
    expect(redactedJson).not.toContain(k2);
    expect(redactedJson).not.toContain("json_raw_secret_98765");

    const basicCred = Buffer.from("alice:super_secret_pw").toString("base64");
    const redactedBasic = redactSecrets(
      `Authorization: Basic ${basicCred} and raw Basic ${basicCred}`,
    );
    expect(redactedBasic).not.toContain(basicCred);

    const capUrlLog =
      "delivery failed for https://hooks.slack.com/services/T0001/B0002/cap_path_secret_xyz99 and https://onlytok@hooks.acme.com/cb";
    const redactedCapUrl = redactSecrets(capUrlLog);
    expect(redactedCapUrl).not.toContain("cap_path_secret_xyz99");
    expect(redactedCapUrl).not.toContain("onlytok");
    expect(redactedCapUrl).toContain("https://hooks.slack.com/[REDACTED]");
    expect(redactedCapUrl).toContain("https://hooks.acme.com/[REDACTED]");

    const upperTokens = redactSecrets(
      `WHSEC_${Buffer.from("upper_secret_value_1234").toString("base64")} NECH_PAT_ABCDEF12345678 Sk_live_AbCdEf123456`,
    );
    expect(upperTokens).toBe(`${REDACTED} ${REDACTED} ${REDACTED}`);

    const triggerKeys = redactSecrets(
      "trigger failed with tr_dev_abc123456789 and tr_prod_XYZ987654321 and tr_stg_0123456789 and tr_test_abcdef0123",
    );
    expect(triggerKeys).toBe(
      `trigger failed with ${REDACTED} and ${REDACTED} and ${REDACTED} and ${REDACTED}`,
    );

    const circular: Record<string, unknown> = {
      ok: "visible",
      secret: "hidden_cycle_secret",
    };
    circular.self = circular;
    const redactedCycle = redactUnknown(circular);
    expect(JSON.stringify(redactedCycle)).not.toContain("hidden_cycle_secret");
    expect(JSON.stringify(redactedCycle)).toContain("[CIRCULAR]");
  });

  test("[control:b10-egress-p3] honors deadlineMs and nowMs lazily in direct sendPinned and maps wall-clock DNS deadline overruns to EgressTimeout without masking DestinationRejected or standalone DNS timeouts", async () => {
    const destUrl = `https://localhost:${goodServer.port}/ok`;
    const parsed = parseDestinationUrl(destUrl, { allowLoopback: true });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const pinned = await Effect.runPromise(
      resolveDestination(parsed.value, {
        allowLoopback: true,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    );

    const expiredDirect = await Effect.runPromiseExit(
      sendPinned(
        pinned,
        { method: "POST", body: "expired-direct" },
        {
          ca: certs.caCertPem,
          deadlineMs: 1000,
          nowMs: () => 1000,
        },
      ),
    );
    expect(expiredDirect._tag).toBe("Failure");
    if (expiredDirect._tag === "Failure") {
      const fail = Cause.findFail(expiredDirect.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("EgressTimeout");
      }
    }

    const nanDirect = await Effect.runPromiseExit(
      sendPinned(
        pinned,
        { method: "POST", body: "nan-direct" },
        {
          ca: certs.caCertPem,
          deadlineMs: Number.NaN,
          nowMs: () => 1000,
        },
      ),
    );
    expect(nanDirect._tag).toBe("Failure");
    if (nanDirect._tag === "Failure") {
      const fail = Cause.findFail(nanDirect.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("EgressTimeout");
      }
    }

    let clockMs = 500;
    const deferredEffect = sendPinned(
      pinned,
      { method: "POST", body: "lazy-clock" },
      {
        ca: certs.caCertPem,
        deadlineMs: 1000,
        nowMs: () => clockMs,
      },
    );
    clockMs = 1001;
    const lazyExpired = await Effect.runPromiseExit(deferredEffect);
    expect(lazyExpired._tag).toBe("Failure");
    if (lazyExpired._tag === "Failure") {
      const fail = Cause.findFail(lazyExpired.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("EgressTimeout");
      }
    }

    const dnsOverrun = await Effect.runPromiseExit(
      deliverToStoredDestination(
        destUrl,
        { method: "POST", body: "dns-deadline-overrun" },
        {
          allowLoopback: true,
          ca: certs.caCertPem,
          timeoutMs: 2_000,
          deadlineMs: Date.now() + 80,
          lookup: async () =>
            new Promise((resolve) => {
              setTimeout(
                () => resolve([{ address: "127.0.0.1", family: 4 }]),
                300,
              );
            }),
        },
      ),
    );
    expect(dnsOverrun._tag).toBe("Failure");
    if (dnsOverrun._tag === "Failure") {
      const fail = Cause.findFail(dnsOverrun.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("EgressTimeout");
      }
    }

    const dnsCapBeforeDeadline = await Effect.runPromiseExit(
      deliverToStoredDestination(
        destUrl,
        { method: "POST", body: "dns-cap-before-deadline" },
        {
          allowLoopback: true,
          ca: certs.caCertPem,
          timeoutMs: 60,
          deadlineMs: Date.now() + 5_000,
          lookup: async () =>
            new Promise((resolve) => {
              setTimeout(
                () => resolve([{ address: "127.0.0.1", family: 4 }]),
                300,
              );
            }),
        },
      ),
    );
    expect(dnsCapBeforeDeadline._tag).toBe("Failure");
    if (dnsCapBeforeDeadline._tag === "Failure") {
      const fail = Cause.findFail(dnsCapBeforeDeadline.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("EgressDnsError");
      }
    }

    const privateAtDeadline = await Effect.runPromiseExit(
      sendPinned(
        { ...pinned, pinnedIp: "10.0.0.1", allowLoopback: false },
        { method: "POST", body: "private-at-deadline" },
        {
          ca: certs.caCertPem,
          deadlineMs: 1000,
          nowMs: () => 2000,
        },
      ),
    );
    expect(privateAtDeadline._tag).toBe("Failure");
    if (privateAtDeadline._tag === "Failure") {
      const fail = Cause.findFail(privateAtDeadline.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("DestinationRejected");
      }
    }

    const headDest = parseDestinationUrl(
      `https://localhost:${goodServer.port}/head-large`,
      { allowLoopback: true },
    );
    expect(headDest.ok).toBe(true);
    if (!headDest.ok) return;
    const headPinned = await Effect.runPromise(
      resolveDestination(headDest.value, {
        allowLoopback: true,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    );
    const headResult = await Effect.runPromiseExit(
      sendPinned(
        headPinned,
        { method: "HEAD" },
        { ca: certs.caCertPem, maxResponseBytes: 1024 },
      ),
    );
    expect(Exit.isSuccess(headResult)).toBe(true);
    if (Exit.isSuccess(headResult)) {
      expect(headResult.value.status).toBe(200);
      expect(headResult.value.headers["content-length"]).toBe("1048576");
      expect(headResult.value.body.byteLength).toBe(0);
    }
  });
});
