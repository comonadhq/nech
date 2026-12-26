import { expect, test } from "bun:test";
import {
  changesFilesOfGuest,
  describeUploadRefusal,
} from "../src/lib/guest-session-model";

test("[control:guest-page-files] the page of a guest reads its files again when a message can show or hide one", () => {
  expect(
    (
      [
        "message.created",
        "message.updated",
        "message.deleted",
        "artefact.updated",
        "resync",
      ] as const
    ).map(changesFilesOfGuest),
  ).toEqual([true, true, true, true, true]);
  expect(
    (
      ["ready", "membership.changed", "request.updated", "revoked"] as const
    ).map(changesFilesOfGuest),
  ).toEqual([false, false, false, false]);
});

test("[control:guest-page-full] a full workspace, a read-only one and a file that is too large for the rest tell a guest the next step and nothing that can be wrong", () => {
  for (const message of [
    "workspace storage quota exceeded",
    "workspace is read-only until billing is restored",
  ])
    expect(describeUploadRefusal("QUOTA_EXCEEDED", message)).toBe(
      "This workspace cannot take this file now. Ask the person who invited you.",
    );
  expect(describeUploadRefusal("INVALID_INPUT", "Choose a file")).toBe(
    "Choose a file",
  );
});
