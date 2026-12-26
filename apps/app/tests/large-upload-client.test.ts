import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FileTile,
  type FileTileState,
} from "../src/components/files/file-tile";
import { answerOfBytes, answerOfStart } from "../src/lib/large-upload-client";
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
    expect(
      answerOfBytes(
        bytes(400, refusal("INVALID_INPUT", "The connection is too slow.")),
      ),
    ).toEqual({ kind: "refused", reason: "The connection is too slow" });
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
    expect(wordsOf(state)).toEqual({ words, width });
});
