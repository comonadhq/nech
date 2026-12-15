import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { DomainVerificationPort } from "@nech/application";
import { parseContactId } from "@nech/auth";
import {
  parseVerificationDomain,
  matchWellKnown,
  parseWellKnownFetch,
} from "@nech/domain";
import { makeDomainVerificationLayer } from "../src/domain-verification";

test("[control:b17-domain-live-loopback] pinned GET uses TLS, refuses redirects and enforces the JSON byte limit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nech-verification-"));
  try {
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
    if (cert.exitCode !== 0) throw new Error(cert.stderr.toString());
    const ca = readFileSync(join(dir, "tls.crt"));
    let status = 200,
      contentType = "application/json; charset=utf-8",
      body = "";
    const requests: string[] = [];
    const server = createServer(
      { key: readFileSync(join(dir, "tls.key")), cert: ca },
      (req, res) => {
        requests.push([req.method, req.url, req.headers.accept].join(" "));
        res.writeHead(status, {
          "content-type": contentType,
          location: "/elsewhere",
        });
        res.end(body);
      },
    );
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("no TLS port");
      const live = makeDomainVerificationLayer({
        loopback: { port: address.port, ca },
      });
      const id = parseContactId("11111111-1111-4111-8111-111111111111");
      if (!id.ok) throw new Error(id.error);
      for (const host of ["acme-agent.dev", "xn--bcher-kva.dev"]) {
        const domain = parseVerificationDomain(host);
        if (!domain.ok) throw new Error("invalid domain");
        const claim = {
          domain: domain.value,
          contactId: id.value,
          challenge: "a".repeat(43),
        };
        const fetch = () =>
          Effect.runPromise(
            Effect.gen(function* () {
              return yield* (yield* DomainVerificationPort).fetchWellKnown(
                claim.domain,
              );
            }).pipe(Effect.provide(live)),
          );
        const valid = { nechAgent: 1, contacts: [claim] };
        body = JSON.stringify(valid).padEnd(16384);
        status = 200;
        contentType = "application/json; charset=utf-8";
        const success = await fetch();
        expect(success).toEqual({ kind: "document", body: valid });
        if (success.kind !== "document") throw new Error("missing document");
        expect(
          matchWellKnown(parseWellKnownFetch({ claim, body: success.body })),
        ).toBe("matched");
        body += " ";
        expect(await fetch()).toEqual({
          kind: "unreachable",
          reason: "too_large",
        });
        for (const invalid of [
          { nechAgent: 1, contacts: [{ ...claim, challenge: "b".repeat(43) }] },
          { contacts: [] },
        ]) {
          body = JSON.stringify(invalid);
          const result = await fetch();
          if (result.kind !== "document")
            throw new Error("expected a JSON document");
          expect(
            matchWellKnown(parseWellKnownFetch({ claim, body: result.body })),
          ).toBe("mismatch");
        }
        body = "{";
        expect(await fetch()).toEqual({ kind: "unreachable", reason: "json" });
        body = JSON.stringify(valid);
        contentType = "text/html";
        expect(await fetch()).toEqual({
          kind: "unreachable",
          reason: "content_type",
        });
        contentType = "application/json";
        status = 302;
        expect(await fetch()).toEqual({
          kind: "unreachable",
          reason: "redirect",
        });
        status = 404;
        expect(await fetch()).toEqual({
          kind: "unreachable",
          reason: "status",
        });
      }
      expect(requests).toEqual(
        Array(16).fill("GET /.well-known/nech-agent.json application/json"),
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
