import { expect, test } from "bun:test";
import { UPLOAD_REFUSALS } from "../apps/api/src/upload-address";
import { answerOfBytes } from "../apps/app/src/lib/large-upload-client";

test("[control:large-page-each-refusal] the page knows each refusal of the bytes, and none of its words names a link", () => {
  const namesOf: Record<string, string[]> = {};
  for (const [name, spec] of Object.entries(UPLOAD_REFUSALS)) {
    const answer = answerOfBytes({
      kind: "answer",
      status: spec.httpStatus,
      retryAfter: null,
      body: { error: { code: spec.code, message: spec.message } },
    });
    expect([name, JSON.stringify(answer).includes("link")]).toEqual([
      name,
      false,
    ]);
    namesOf[answer.kind] = [...(namesOf[answer.kind] ?? []), name];
  }
  expect(namesOf).toEqual({
    ended: [
      "ENDED",
      "TRIED_OUT",
      "LAST_TRY_CAN_BE_THERE",
      "ENDED_WHILE_IT_CAME",
      "NO_PLACE_AND_NO_TRY",
    ],
    refused: ["HAS_A_FILE", "HAS_THIS_FILE_PERHAPS", "TOO_LARGE", "OTHER_SIZE"],
    broken: ["BROKEN"],
    busy: ["NO_ANSWER", "NO_DISK"],
    "too-slow": ["TOO_SLOW"],
  });
});
