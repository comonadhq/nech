import { expect, test } from "bun:test";
import {
  FILE_PLACE_LIMITS,
  LONGEST_FILE_REQUEST_SECONDS,
} from "../apps/api/src/file-places";
import { RECEIVER_LIMITS } from "../apps/api/src/file-receiver";
import { CHAT_FILE_MAX_BYTES } from "../apps/app/src/lib/file-words";
import { LARGE_UPLOAD_LIMITS } from "../apps/app/src/lib/large-upload";
import { MAX_ARTEFACT_UPLOAD_BYTES } from "../packages/domain/src";

const LONGEST_DATABASE_CALL_MS = 10_000;

test("[control:large-page-times] the app ends no call that the API still works on", () => {
  const beforeTheBytes =
    RECEIVER_LIMITS.longestWaitMs + LONGEST_DATABASE_CALL_MS;
  const afterTheBytes =
    LONGEST_DATABASE_CALL_MS +
    FILE_PLACE_LIMITS.longestWaitMs +
    FILE_PLACE_LIMITS.longestHoldMs;
  expect(LARGE_UPLOAD_LIMITS.silentMs).toBeGreaterThan(beforeTheBytes);
  expect(LARGE_UPLOAD_LIMITS.silentAfterLastByteMs).toBeGreaterThan(
    Math.max(afterTheBytes, LONGEST_FILE_REQUEST_SECONDS * 1_000),
  );
});

test("[control:large-page-size] the app and the API have the same limit for one file", () => {
  expect(CHAT_FILE_MAX_BYTES).toBe(MAX_ARTEFACT_UPLOAD_BYTES);
});
