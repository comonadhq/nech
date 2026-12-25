import { describe, expect, test } from "bun:test";
import {
  addFiles,
  filesToSend,
  leftOutWords,
  type ChosenFile,
} from "../src/lib/chosen-files";
import { whoGetsFiles, whoSeesFiles, type Readers } from "../src/lib/readers";

const NOW = new Date(2026, 11, 25, 9, 5, 7);

function fileOf(name: string, size = 10, lastModified = 1): File {
  return new File([new Uint8Array(size)], name, { lastModified });
}

function add(
  added: readonly File[],
  options: {
    readonly chosen?: readonly ChosenFile[];
    readonly storedCount?: number;
    readonly isPasted?: boolean;
  } = {},
) {
  let count = options.chosen?.length ?? 0;
  return addFiles({
    chosen: options.chosen ?? [],
    storedCount: options.storedCount ?? 0,
    added,
    isPasted: options.isPasted ?? false,
    now: NOW,
    newId: () => `f${(count += 1)}`,
  });
}

const namesOf = (files: readonly ChosenFile[]) => files.map(({ name }) => name);

describe("Files for one message", () => {
  test("[control:chat-files-limit] ten files find a place, the next ones are counted, and files of the chat take a place too", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      fileOf(`photo-${index}.jpg`),
    );
    const first = add(many);
    expect(first.files).toHaveLength(10);
    expect(first.leftOutCount).toBe(2);
    expect(leftOutWords(first.leftOutCount)).toBe(
      "One message takes 10 files. 2 files are not here.",
    );
    const withStored = add(many, { storedCount: 7 });
    expect(withStored.files).toHaveLength(3);
    expect(withStored.leftOutCount).toBe(9);
    expect(add([fileOf("one-more.jpg")], { chosen: first.files })).toEqual({
      files: first.files,
      leftOutCount: 1,
    });
  });

  test("[control:chat-files-refused] a file that is too large or empty says why, takes no place, and does not go out", () => {
    const { files, leftOutCount } = add([
      fileOf("workshop.mov", 4_000_001),
      fileOf("empty.txt", 0),
      ...Array.from({ length: 10 }, (_, index) => fileOf(`photo-${index}.jpg`)),
      fileOf("limit.jpg", 4_000_000),
    ]);
    expect(files[0]?.refusal).toBe("4.1 MB. The limit is 4 MB");
    expect(files[1]?.refusal).toBe("This file is empty");
    expect(filesToSend(files)).toHaveLength(10);
    expect(leftOutCount).toBe(1);
    expect(add([fileOf("limit.jpg", 4_000_000)]).files[0]?.refusal).toBeNull();
  });

  test("[control:chat-files-same] the same file joins one time, and a changed one joins again", () => {
    const one = add([fileOf("offer.pdf")]);
    expect(add([fileOf("offer.pdf")], { chosen: one.files }).files).toEqual(
      one.files,
    );
    const changed = add([fileOf("offer.pdf", 11, 2)], { chosen: one.files });
    expect(namesOf(changed.files)).toEqual(["offer.pdf", "offer.pdf"]);
  });

  test("[control:chat-files-names] a pasted screenshot gets a name with its time, and no name hides its ending or a folder", () => {
    expect(
      namesOf(add([fileOf("image.png")], { isPasted: true }).files),
    ).toEqual(["Pasted picture 2026-12-25 09.05.07.png"]);
    expect(namesOf(add([fileOf("image.png")]).files)).toEqual(["image.png"]);
    expect(
      namesOf(
        add([
          fileOf("invoice\u202egpj.exe"),
          fileOf("a\\b/c.txt"),
          fileOf(".."),
          fileOf(`${"x".repeat(300)}.pdf`),
        ]).files,
      ),
    ).toEqual([
      "invoicegpj.exe",
      "a-b-c.txt",
      "file",
      `${"x".repeat(251)}.pdf`,
    ]);
  });
});

describe("Who gets the files", () => {
  const member = (
    participantId: string,
    kind: Readers["members"][number]["kind"],
  ): Readers["members"][number] => ({
    participantId,
    kind,
    conversationRole: "member",
    workspaceRole: "member",
    displayName: participantId,
    handle: participantId,
    primaryProvider: null,
  });
  const readersOf = (
    channelLabel: string | null,
    ...members: Readers["members"]
  ): Readers => ({
    members: [member("me", "human"), ...members],
    viewerParticipantId: "me",
    channelLabel,
  });

  test("[control:chat-files-readers] the line counts the other people, AIs and guests, and never the sender", () => {
    const all = readersOf(
      "#office",
      member("a", "human"),
      member("b", "human"),
      member("c", "agent"),
      member("d", "external_contact"),
    );
    expect(whoGetsFiles(all, 2)).toBe(
      "2 people, 1 AI and 1 guest in #office get 2 files",
    );
    expect(whoGetsFiles(readersOf(null, member("a", "human")), 1)).toBe(
      "1 person gets 1 file",
    );
    expect(whoGetsFiles(readersOf("#office"), 1)).toBe(
      "Nobody else is here yet. The message has 1 file",
    );
    expect(whoSeesFiles(readersOf("#office", member("c", "agent")))).toBe(
      "1 AI sees them after you press Send",
    );
  });
});
