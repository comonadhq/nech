import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FileTile,
  type FileTileState,
} from "../src/components/files/file-tile";
import { needsOpenApp } from "../src/lib/chosen-files";
import { answerOfBytes, answerOfStart } from "../src/lib/large-upload-client";
import type { FileProgress } from "../src/lib/file-sending";
import { saidStep } from "../src/lib/said-steps";
import type { UploadAnswer } from "../src/lib/upload-address";
import { createElement } from "react";

const refusal = (code: string, message: string) => ({
  error: { code, message },
});
const bytes = (
  status: number,
  body: unknown = null,
  retryAfter: string | null = null,
): UploadAnswer => ({ kind: "answer", status, retryAfter, body });
const STORED = {
  kind: "stored",
  stored: { artefactId: "artefact", versionId: "version" },
} as const;

describe("The answers to a large file", () => {
  test("[control:large-page-start-answers] each answer of the start leads to one step", () => {
    const open = {
      state: "open",
      secret: "invented",
      uploadUrl: "https://api.example/v1/artefacts/upload-address",
      expiresAt: "2027-01-01T00:00:00.000Z",
    };
    expect(answerOfStart(201, open)).toEqual({
      kind: "open",
      address: { secret: "invented", uploadUrl: open.uploadUrl },
    });
    expect(
      answerOfStart(201, {
        state: "stored",
        artefactId: "artefact",
        versionId: "version",
      }),
    ).toEqual(STORED);
    expect(answerOfStart(401, null)).toEqual({ kind: "signed-out" });
    expect(
      answerOfStart(409, refusal("CONFLICT", "somebody took this file back")),
    ).toEqual({ kind: "gone" });
    for (const status of [403, 404])
      expect(answerOfStart(status, null)).toEqual({ kind: "no-access" });
    for (const status of [429, 503])
      expect(answerOfStart(status, null)).toEqual({ kind: "busy" });
    for (const [status, payload] of [
      [500, null],
      [502, null],
      [201, null],
      [201, { ...open, uploadUrl: "no address" }],
      [201, { state: "stored", artefactId: "artefact" }],
    ] as const)
      expect(answerOfStart(status, payload)).toEqual({ kind: "no-answer" });
    expect(
      answerOfStart(
        402,
        refusal(
          "QUOTA_EXCEEDED",
          "You reached the limit of one day for files above 4 MB. Send a smaller file, or try again tomorrow.",
        ),
      ),
    ).toEqual({
      kind: "refused",
      reason:
        "You reached the limit of one day for files above 4 MB. Send a smaller file, or try again tomorrow",
    });
  });

  test("[control:large-page-start-words] a refusal of the start gives words for people and never the words for a log", () => {
    const wordsOf = (status: number, code: string, message: string) =>
      answerOfStart(status, refusal(code, message));
    for (const [status, code, message, reason] of [
      [
        409,
        "CONFLICT",
        "request conflict",
        "Nech did not take this file. Add it again",
      ],
      [
        409,
        "CONFLICT",
        "cannot publish artefact to archived conversation",
        "This channel is archived, so nobody can send a file there",
      ],
      [
        402,
        "QUOTA_EXCEEDED",
        "workspace is read-only (deletion_scheduled)",
        "This workspace is read-only now, so nobody can add a file",
      ],
      [
        402,
        "QUOTA_EXCEEDED",
        "workspace storage quota exceeded (2 of 1)",
        "This workspace has no space left for files",
      ],
      [
        402,
        "QUOTA_EXCEEDED",
        "10 of your files are on their way. Wait until one is there.",
        "10 of your files are on their way. Wait until one is there",
      ],
      [400, "INVALID_INPUT", "invalid mimeType", "Nech did not take this file"],
    ] as const)
      expect(wordsOf(status, code, message)).toEqual({
        kind: "refused",
        reason,
      });
  });

  test("[control:large-page-bytes-answers] each answer to the bytes leads to one step, and no words name a link", () => {
    expect(
      answerOfBytes(
        bytes(201, { artefactId: "artefact", versionId: "version" }),
      ),
    ).toEqual(STORED);
    expect(answerOfBytes({ kind: "no_answer", afterMs: 1 })).toEqual({
      kind: "broken",
    });
    expect(answerOfBytes(bytes(201, "half an answer"))).toEqual({
      kind: "broken",
    });
    expect(answerOfBytes(bytes(502))).toEqual({ kind: "broken" });
    expect(
      answerOfBytes(
        bytes(404, refusal("ARTEFACT_UNAVAILABLE", "This link ended.")),
      ),
    ).toEqual({ kind: "ended" });
    expect(
      answerOfBytes(
        bytes(409, refusal("CONFLICT", "This link already has a file.")),
      ),
    ).toEqual({
      kind: "refused",
      reason:
        "Nech has a different file from this upload. Choose the file again",
    });
    expect(answerOfBytes(bytes(400))).toEqual({
      kind: "refused",
      reason: "Nech did not take this file",
    });
  });

  test("[control:large-page-busy-time] the app waits for the time that the API names, and for one minute at most", () => {
    const waitOf = (retryAfter: string | null) =>
      answerOfBytes(bytes(503, null, retryAfter));
    expect(waitOf("7")).toEqual({ kind: "busy", waitMs: 7_000 });
    expect(waitOf("0")).toEqual({ kind: "busy", waitMs: 1_000 });
    expect(waitOf("86400")).toEqual({ kind: "busy", waitMs: 60_000 });
    for (const unknown of [null, "soon"])
      expect(waitOf(unknown)).toEqual({ kind: "busy", waitMs: 5_000 });
  });
});

test("[control:large-page-words] the tile says each step, and it says ready only after the answer", () => {
  const file = {
    id: "a",
    name: "workshop.mov",
    file: new File([new Uint8Array(18_200_000)], "workshop.mov"),
    refusal: null,
  };
  const wordsOf = (state: FileTileState) => {
    const html = renderToStaticMarkup(createElement(FileTile, { file, state }));
    return {
      words: html.replace(/<[^>]+>/g, "").replace("workshop.mov", ""),
      width: /width:(\d+%)/.exec(html)?.[1] ?? null,
      bar: /role="progressbar" aria-label="([^"]+)" aria-valuemin="0" aria-valuemax="100" aria-valuenow="(\d+)"/
        .exec(html)
        ?.slice(1),
    };
  };
  const stored = { artefactId: "a", versionId: "v" };
  for (const [state, words, width] of [
    [{ kind: "chosen" }, "18.2 MB", null],
    [{ kind: "waiting" }, "18.2 MB, waits", null],
    [{ kind: "no-connection" }, "Waits for your connection", null],
    [
      { kind: "uploading", percent: 43, isAgain: false },
      "18.2 MB, 43 %",
      "43%",
    ],
    [
      { kind: "uploading", percent: 8, isAgain: true },
      "Starts again, 8 %",
      "8%",
    ],
    [
      { kind: "uploading", percent: null, isAgain: false },
      "18.2 MB, goes to Nech",
      null,
    ],
    [{ kind: "saving" }, "Nech saves it", null],
    [{ kind: "checking", stored }, "Nech checks it for viruses", null],
    [{ kind: "ready", stored }, "18.2 MB, ready", null],
  ] as const)
    expect(wordsOf(state)).toEqual({
      words,
      width,
      bar:
        width === null ? undefined : ["workshop.mov", width.replace("%", "")],
    });
});

test("[control:large-page-open-app] the line about the open app stands for a large file until the message is out, and never for a small one", () => {
  const withSize = (size: number, name: string) => ({
    id: name,
    name,
    file: new File([new Uint8Array(size)], name),
    refusal: null,
  });
  const small = withSize(4_000_000, "small.pdf");
  const photo = withSize(4_000_001, "IMG_1.HEIC");
  expect(needsOpenApp([small])).toBe(false);
  expect(needsOpenApp([small, photo])).toBe(true);
});

test("[control:large-page-said] a screen reader hears each change of a large file one time, never a percent, and nothing for a small file", () => {
  const stored = { artefactId: "a", versionId: "v" };
  const steps: readonly FileProgress[] = [
    { kind: "waiting" },
    { kind: "uploading", percent: null, isAgain: false },
    { kind: "waiting" },
    { kind: "uploading", percent: 0, isAgain: false },
    { kind: "uploading", percent: 43, isAgain: false },
    { kind: "no-connection" },
    { kind: "uploading", percent: 0, isAgain: true },
    { kind: "uploading", percent: 8, isAgain: true },
    { kind: "waiting" },
    { kind: "uploading", percent: 0, isAgain: true },
    { kind: "saving" },
    { kind: "checking", stored },
    { kind: "ready", stored },
  ];
  const heardOn = (openUntil: string | null) =>
    steps.flatMap((now, index) => {
      const before = steps[index - 1] ?? now;
      return saidStep("workshop.mov", before, now, openUntil) ?? [];
    });
  const after = [
    "workshop.mov waits for your connection.",
    "workshop.mov starts again.",
    "workshop.mov waits.",
    "workshop.mov starts again.",
    "Nech saves workshop.mov.",
  ];
  expect(heardOn(null)).toEqual(["workshop.mov is on its way.", ...after]);
  expect(heardOn("the message is out")).toEqual([
    "workshop.mov is on its way. Keep the app open until the message is out.",
    ...after,
  ]);
});
