import { expect, test } from "bun:test";
import { changesFilesOfGuest } from "../src/lib/guest-session-model";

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
