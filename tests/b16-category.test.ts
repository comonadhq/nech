import { describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join, resolve } from "node:path";
import type { MessageMentionDto } from "@nech/contracts";
import {
  linkMentionView,
  renderMessageMentions,
  scanMentionView,
  segmentMentionView,
  type LinkedMentionView,
  type MentionViewInput,
  type MessageTextSegments,
  type ScannedMentionView,
} from "../apps/app/src/lib/mention-render";
import {
  exitCodeFor,
  parseCliFailure,
  type CliFailure,
  type ExitCode,
  type HttpFailureObservation,
} from "../packages/sdk/cli/src/http";

const REPO_ROOT = resolve(import.meta.dir, "..");

function identity<T>(value: T): T {
  return value;
}

function compose<A, B, C>(
  g: (value: B) => C,
  f: (value: A) => B,
): (value: A) => C {
  return (value) => g(f(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function loadMentionVectorInputs(): readonly MentionViewInput[] {
  const fixturePath = join(
    REPO_ROOT,
    "packages",
    "contracts",
    "tests",
    "fixtures",
    "inline-mention-vectors.v1.json",
  );
  const parsed: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  if (!isRecord(parsed) || !Array.isArray(parsed.cases)) {
    throw new Error("inline-mention-vectors fixture must expose a cases array");
  }
  const baseMentions: readonly MessageMentionDto[] = [
    {
      participantId: "11111111-1111-4111-8111-111111111111",
      displayName: "Bob",
      handle: "bob",
      source: "inline",
    },
    {
      participantId: "22222222-2222-4222-8222-222222222222",
      displayName: "Carol",
      handle: "carol",
      source: "inline",
    },
    {
      participantId: "33333333-3333-4333-8333-333333333333",
      displayName: "Former Member",
      handle: null,
      source: "inline",
    },
  ];
  const inputs: MentionViewInput[] = [];
  for (const entry of parsed.cases) {
    if (!isRecord(entry) || !Array.isArray(entry.blocks)) {
      throw new Error("each vector case must expose a blocks array");
    }
    const extraMentions: MessageMentionDto[] = [];
    if (Array.isArray(entry.tokens)) {
      for (const token of entry.tokens) {
        if (!isRecord(token)) continue;
        if (token.kind === "id" && typeof token.participantId === "string") {
          const exists = baseMentions.some(
            (mention) => mention.participantId === token.participantId,
          );
          if (!exists) {
            extraMentions.push({
              participantId: token.participantId,
              displayName: "Vector Target",
              handle: "vector-target",
              source: "inline",
            });
          }
        }
      }
    }
    inputs.push({
      blocks: entry.blocks,
      mentions: [...baseMentions, ...extraMentions],
    });
  }
  return inputs;
}

const HTTP_FAILURE_CASES: readonly (readonly [
  HttpFailureObservation,
  ExitCode,
])[] = [
  [
    {
      status: 302,
      body: { error: { code: "FOUND", message: "moved" } },
    },
    3,
  ],
  [
    {
      status: 400,
      body: { error: { code: "INVALID_INPUT", message: "bad input" } },
    },
    2,
  ],
  [
    {
      status: 401,
      body: { error: { code: "UNAUTHENTICATED", message: "missing token" } },
    },
    3,
  ],
  [
    {
      status: 403,
      body: { error: { code: "FORBIDDEN", message: "missing scope" } },
    },
    3,
  ],
  [
    {
      status: 404,
      body: { error: { code: "NOT_FOUND", message: "not found" } },
    },
    4,
  ],
  [
    {
      status: 409,
      body: {
        error: {
          code: "MEMORY_VERSION_CONFLICT",
          message: "stale version",
          details: {
            memoryId: "44444444-4444-4444-8444-444444444444",
            currentVersion: 3,
          },
        },
      },
    },
    5,
  ],
  [
    {
      status: 429,
      body: { error: { code: "RATE_LIMITED", message: "slow down" } },
    },
    6,
  ],
  [
    {
      status: 503,
      body: "service unavailable",
    },
    6,
  ],
];

const DIRECT_CLI_FAILURES: readonly CliFailure[] = [
  { kind: "usage", message: "missing flag" },
  { kind: "config", message: "bad config", unsafeFile: false },
  { kind: "config", message: "group readable", unsafeFile: true },
  {
    kind: "network",
    message: "timeout",
    attempts: 3,
    ambiguous: true,
    idempotencyKey: "k1",
  },
  { kind: "interrupted", idempotencyKey: null },
  {
    kind: "replay",
    reason: "pending",
    idempotencyKey: "k1",
    replayFile: "/tmp/replay.json",
  },
  {
    kind: "replay",
    reason: "missing",
    idempotencyKey: "k2",
    replayFile: "/tmp/missing.json",
  },
  {
    kind: "replay",
    reason: "foreign",
    idempotencyKey: "k3",
    replayFile: "/tmp/foreign.json",
  },
  { kind: "secret", field: "body" },
];

function recordPureEffects<T>(run: () => T): {
  readonly result: T;
  readonly effects: readonly string[];
} {
  const effects: string[] = [];
  const blockedFetch: typeof fetch = Object.assign(
    () => {
      effects.push("fetch");
      throw new Error("unexpected fetch in pure arrow");
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(blockedFetch);
  const nowSpy = spyOn(Date, "now").mockImplementation(() => {
    effects.push("Date.now");
    return 0;
  });
  const randomSpy = spyOn(Math, "random").mockImplementation(() => {
    effects.push("Math.random");
    return 0;
  });
  const uuidSpy = spyOn(crypto, "randomUUID").mockImplementation(() => {
    effects.push("crypto.randomUUID");
    return "00000000-0000-4000-8000-000000000000";
  });
  const readSpy = spyOn(fs, "readFileSync").mockImplementation(() => {
    effects.push("fs.readFileSync");
    throw new Error("unexpected fs.readFileSync in pure arrow");
  });
  try {
    return { result: run(), effects };
  } finally {
    fetchSpy.mockRestore();
    nowSpy.mockRestore();
    randomSpy.mockRestore();
    uuidSpy.mockRestore();
    readSpy.mockRestore();
  }
}

describe("B16 pure category laws for mention rendering and CLI error mapping", () => {
  const mentionInputs = loadMentionVectorInputs();

  test("[control:b16-category-id-left] id o f equals f on all five pure arrows with zero effects", () => {
    expect(mentionInputs.length).toBeGreaterThanOrEqual(80);
    const { effects } = recordPureEffects(() => {
      for (const input of mentionInputs) {
        const scanned: ScannedMentionView = scanMentionView(input);
        expect(
          compose(identity<ScannedMentionView>, scanMentionView)(input),
        ).toEqual(scanned);

        const linked: LinkedMentionView = linkMentionView(scanned);
        expect(
          compose(identity<LinkedMentionView>, linkMentionView)(scanned),
        ).toEqual(linked);

        const segments: MessageTextSegments = segmentMentionView(linked);
        expect(
          compose(identity<MessageTextSegments>, segmentMentionView)(linked),
        ).toEqual(segments);
      }

      for (const [observation] of HTTP_FAILURE_CASES) {
        const failure: CliFailure = parseCliFailure(observation);
        expect(
          compose(identity<CliFailure>, parseCliFailure)(observation),
        ).toEqual(failure);

        const code: ExitCode = exitCodeFor(failure);
        expect(compose(identity<ExitCode>, exitCodeFor)(failure)).toEqual(code);
      }

      for (const failure of DIRECT_CLI_FAILURES) {
        const code: ExitCode = exitCodeFor(failure);
        expect(compose(identity<ExitCode>, exitCodeFor)(failure)).toEqual(code);
      }
    });
    expect(effects).toEqual([]);
  });

  test("[control:b16-category-id-right] f o id equals f on all five pure arrows with zero effects", () => {
    const { effects } = recordPureEffects(() => {
      for (const input of mentionInputs) {
        const scanned = scanMentionView(input);
        expect(
          compose(scanMentionView, identity<MentionViewInput>)(input),
        ).toEqual(scanned);

        const linked = linkMentionView(scanned);
        expect(
          compose(linkMentionView, identity<ScannedMentionView>)(scanned),
        ).toEqual(linked);

        const segments = segmentMentionView(linked);
        expect(
          compose(segmentMentionView, identity<LinkedMentionView>)(linked),
        ).toEqual(segments);
      }

      for (const [observation] of HTTP_FAILURE_CASES) {
        const failure = parseCliFailure(observation);
        expect(
          compose(
            parseCliFailure,
            identity<HttpFailureObservation>,
          )(observation),
        ).toEqual(failure);

        const code = exitCodeFor(failure);
        expect(compose(exitCodeFor, identity<CliFailure>)(failure)).toEqual(
          code,
        );
      }

      for (const failure of DIRECT_CLI_FAILURES) {
        const code = exitCodeFor(failure);
        expect(compose(exitCodeFor, identity<CliFailure>)(failure)).toEqual(
          code,
        );
      }
    });
    expect(effects).toEqual([]);
  });

  test("[control:b16-category-assoc] mention and CLI pure composites associate and match renderMessageMentions with zero effects", () => {
    const leftGrouped = compose(
      compose(segmentMentionView, linkMentionView),
      scanMentionView,
    );
    const rightGrouped = compose(
      segmentMentionView,
      compose(linkMentionView, scanMentionView),
    );
    const cliComposite = compose(exitCodeFor, parseCliFailure);

    const { effects } = recordPureEffects(() => {
      let linkedSpansSeen = 0;
      let unlinkedSpansSeen = 0;
      const seenCodes = new Set<ExitCode>();
      for (const input of mentionInputs) {
        const left = leftGrouped(input);
        const right = rightGrouped(input);
        const direct = renderMessageMentions(input);
        expect(left).toEqual(right);
        expect(left).toEqual(direct);
        for (const block of left) {
          for (const segment of block) {
            if (segment.kind === "mention") linkedSpansSeen += 1;
            else if (segment.text.includes("@")) unlinkedSpansSeen += 1;
          }
        }
      }

      for (const [observation, expectedCode] of HTTP_FAILURE_CASES) {
        const viaComposite = cliComposite(observation);
        const leftIdAssoc = compose(
          compose(identity<ExitCode>, exitCodeFor),
          parseCliFailure,
        )(observation);
        const rightIdAssoc = compose(
          identity<ExitCode>,
          compose(exitCodeFor, parseCliFailure),
        )(observation);
        expect(viaComposite).toBe(expectedCode);
        expect(leftIdAssoc).toBe(viaComposite);
        expect(rightIdAssoc).toBe(viaComposite);
        seenCodes.add(viaComposite);
      }
      expect(linkedSpansSeen).toBeGreaterThan(0);
      expect(unlinkedSpansSeen).toBeGreaterThan(0);
      expect(seenCodes.size).toBe(5);
    });
    expect(effects).toEqual([]);
  });
});
