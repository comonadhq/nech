import { expect, test } from "bun:test";
import { Effect } from "effect";
import {
  UPLOAD_ADDRESS_TRIES,
  APP_UPLOAD_LIMITS,
  describeUploadAddress,
  parseCreateUploadAddressCommand,
  UPLOAD_LIMITS,
  uploadLimitsFor,
} from "../src";

const describe = (filename: string) =>
  describeUploadAddress({
    token: "nech_upl_secret",
    filename,
    certainUntil: new Date("2026-12-25T14:15:30Z"),
    uploadUrl: "https://api.nech.ai/v1/artefacts/upload-address",
    pageUrl: "https://app.nech.ai/upload",
  });

test("the command holds a plain name, and never a name that a shell reads as something else", () => {
  for (const name of ["plan.png", "My plan v2.pdf", "a_b-c.txt"])
    expect(describe(name).command).toBe(
      `curl -sS --retry 5 --retry-max-time 120 -g -T "${name}" -H "Authorization: Bearer nech_upl_secret" "https://api.nech.ai/v1/artefacts/upload-address"`,
    );
  for (const name of [
    "$(rm -rf ~).png",
    "`id`.png",
    'a".png',
    "a\\.png",
    "-",
    "-o x.png",
    "a;b.png",
    "Räume.png",
    "{a,b}.png",
  ])
    expect(describe(name).command).toContain('-T "<path of the file>"');
});

test("the words name the end and hold no secret", () => {
  const { nextSteps, link } = describe("plan.png");
  expect(link).toBe("https://app.nech.ai/upload#nech_upl_secret");
  expect(nextSteps).toContain("end at 14:15 UTC");
  expect(nextSteps).not.toContain("nech_upl_");
});

test("[control:upload-address-next-steps] the words say who gets the secret, and how many tries it has", () => {
  const { nextSteps } = describe("plan.png");
  for (const words of [
    "Give them only to your user or your own script, and never post them in Nech.",
    "in 10 tries at most",
  ])
    expect(nextSteps).toContain(words);
});

test("a guest has a smaller day, and the limits of all others stay", () => {
  expect(uploadLimitsFor(UPLOAD_LIMITS, false)).toEqual(UPLOAD_LIMITS);
  expect(uploadLimitsFor(UPLOAD_LIMITS, true)).toEqual({
    ...UPLOAD_LIMITS,
    bytesInOneDay: 52_428_800,
  });
  expect(UPLOAD_LIMITS.bytesOfGuestsInOneWorkspace).toBeLessThan(
    UPLOAD_LIMITS.bytesInOneWorkspace,
  );
});

test("the name gives the title and the type when nobody says them", async () => {
  const conversationId = "10000000-0000-4000-8000-000000000001";
  const command = (input: { filename: string; title?: string }) =>
    Effect.runPromise(
      parseCreateUploadAddressCommand({ conversationId, ...input }),
    );
  expect(await command({ filename: " Notes.MD " })).toMatchObject({
    title: "Notes.MD",
    filename: "Notes.MD",
    declaredMimeType: "text/markdown",
  });
  expect(
    await command({ filename: "photo.jpg", title: " Kitchen " }),
  ).toMatchObject({
    title: "Kitchen",
    declaredMimeType: "application/octet-stream",
  });
  const long = await command({ filename: `${"a".repeat(240)}.pdf` });
  expect(long.title).toHaveLength(200);
  await expect(command({ filename: "a/b.png" })).rejects.toThrow();
});

test("[control:app-upload-bad-line] a person can start each large file of a full day ten times", () => {
  const smallestLargeFile = 4_000_000;
  const files = Math.floor(APP_UPLOAD_LIMITS.bytesInOneDay / smallestLargeFile);
  expect(files).toBe(78);
  expect(APP_UPLOAD_LIMITS.filesInOneDay).toBeGreaterThanOrEqual(
    files * UPLOAD_ADDRESS_TRIES,
  );
});
