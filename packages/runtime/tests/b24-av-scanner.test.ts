import { test, expect, spyOn } from "bun:test";
import { Effect } from "effect";
import { EICAR_STANDARD_TEST_STRING } from "@nech/domain";
import * as egress from "../src/egress";
import {
  createLayeredMalwareScanner,
  createHttpMalwareScanner,
  resolveMalwareScannerFromEnv,
} from "../src/av-scanner";

test("[control:b24-av-scanner] quarantines locally before sending bytes for a live verdict", async () => {
  const requests: Request[] = [];
  const remote = createHttpMalwareScanner({
    url: "https://scanner.test",
    token: "test",
    fetch: async (input, init) => {
      requests.push(new Request(input, init));
      return Response.json({ verdict: "infected", signature: "sample" });
    },
  });
  const scanner = createLayeredMalwareScanner(
    resolveMalwareScannerFromEnv({ NECH_AV_LOCAL_ONLY: "1" }),
    remote,
  );
  const scan = (text: string) =>
    Effect.runPromise(
      scanner.scan({
        bytes: Buffer.from(text),
        filename: "x.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
      }),
    );
  expect((await scan(EICAR_STANDARD_TEST_STRING)).verdict).toBe(
    "MALWARE_EICAR_TEST_SIGNATURE",
  );
  expect(requests.length).toBe(0);
  expect((await scan("abc")).verdict).toBe("MALWARE_REMOTE:sample");
  expect(
    requests.map((r) => [
      r.url,
      r.method,
      r.headers.get("authorization"),
      r.headers.get("x-nech-sha256"),
    ]),
  ).toEqual([
    [
      "https://scanner.test/v1/scan",
      "POST",
      "Bearer test",
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    ],
  ]);
});

test("classifies vendor status, verdict, and transport failures", async () => {
  for (const [response, kind, verdict] of [
    [Response.json({ verdict: "clean" }), "clean", "clean"],
    [
      Response.json({ verdict: "infected", signature: "" }),
      "scan_failed",
      "SCANNER_REJECTED:invalid_verdict",
    ],
    [
      Response.json({ verdict: "other" }),
      "scan_failed",
      "SCANNER_REJECTED:invalid_verdict",
    ],
    [new Response("{"), "scan_failed", "SCANNER_REJECTED:invalid_verdict"],
    [
      new Response(null, { status: 403 }),
      "scan_failed",
      "SCANNER_REJECTED:403",
    ],
    [new Response(null, { status: 429 }), "retry", "SCANNER_TRANSIENT:429"],
    [new Response(null, { status: 503 }), "retry", "SCANNER_TRANSIENT:503"],
    [undefined, "retry", "SCANNER_TRANSIENT:transport"],
  ] as const) {
    const scanner = createHttpMalwareScanner({
      url: "https://av.test",
      token: "test",
      fetch: async () => {
        if (!response) throw new Error("disconnected");
        return response;
      },
    });
    const outcome = await Effect.runPromise(
      scanner.scan({
        bytes: Buffer.from("abc"),
        filename: "x",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
      }),
    );
    expect([outcome.kind, outcome.verdict]).toEqual([kind, verdict]);
  }
});

test("remote AV scanner egress rule aligns socketTimeoutMs with the 240s total timeout", () => {
  const spy = spyOn(egress, "createEgressFetch");
  try {
    resolveMalwareScannerFromEnv({
      NECH_AV_SCANNER_URL: "https://scan.lhr.fly.dev",
      NECH_AV_SCANNER_TOKEN: "token",
    });
    const rule = spy.mock.calls[0]?.[0]?.[0];
    expect(rule?.socketTimeoutMs).toBe(240_000);
    expect(rule?.totalTimeoutMs).toBe(240_000);
  } finally {
    spy.mockRestore();
  }
});
