import { describe, expect, test } from "bun:test";
import {
  addedWords,
  addFiles,
  filesToSend,
  libraryFileRefusal,
  leftOutWords,
  refuseUnreadable,
  tooManyFilesWords,
  type ChosenFile,
} from "../src/lib/chosen-files";
import {
  whoGetsFiles,
  whoReads,
  whoSeesFiles,
  type Readers,
} from "../src/lib/readers";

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
      fileOf("workshop.mov", 26_214_401),
      fileOf("empty.txt", 0),
      ...Array.from({ length: 10 }, (_, index) => fileOf(`photo-${index}.jpg`)),
      fileOf("limit.jpg", 4_000_000),
    ]);
    expect(files[0]?.refusal).toBe("26.3 MB. The limit is 25 MB");
    expect(files[1]?.refusal).toBe("This file is empty");
    expect(filesToSend(files)).toHaveLength(10);
    expect(leftOutCount).toBe(1);
    expect(add([fileOf("limit.mov", 26_214_400)]).files[0]?.refusal).toBeNull();
  });

  test("[control:chat-files-large-photo] a photo above the limit joins, and it is refused only when the browser cannot open it", () => {
    const photo = new File([new Uint8Array(5_200_000)], "IMG_1.jpg", {
      type: "image/jpeg",
    });
    const moving = new File([new Uint8Array(5_200_000)], "run.gif", {
      type: "image/gif",
    });
    const { files } = add([photo, moving, fileOf("small.jpg")]);
    const gifWords =
      "5.2 MB. This type of picture can have up to 4 MB, because Nech cannot remove the place where it was made";
    expect(files.map(({ refusal }) => refusal)).toEqual([null, gifWords, null]);
    const after = refuseUnreadable(refuseUnreadable(files, "f1"), "f3");
    expect(after.map(({ refusal }) => refusal)).toEqual([null, gifWords, null]);
  });

  test("[control:large-page-kept-place] a large picture that the browser cannot open goes out only when Nech removes its place", () => {
    const refusalOf = (name: string, type: string, size = 5_200_000) => {
      const file = new File([new Uint8Array(size)], name, { type });
      const { files } = add([file]);
      return refuseUnreadable(files, "f1")[0]?.refusal ?? "goes out";
    };
    for (const [name, type] of [
      ["IMG_1.HEIC", "image/heic"],
      ["IMG_1.HEIC", ""],
      ["IMG_1.heif", "image/heif"],
      ["window.avif", "image/avif"],
      ["damaged.jpg", "image/jpeg"],
      ["damaged.png", "image/png"],
      ["damaged.webp", "image/webp"],
      ["workshop.mov", "video/quicktime"],
      ["offer.pdf", "application/pdf"],
      ["notes", ""],
      ["poster.psd", "image/vnd.adobe.photoshop"],
      ["poster.psd", ""],
      ["map.jp2", "image/jp2"],
      ["map.jp2", ""],
    ] as const)
      expect([name, refusalOf(name, type)]).toEqual([name, "goes out"]);
    for (const [name, type] of [
      ["run.gif", "image/gif"],
      ["run.gif", ""],
      ["scan.tiff", "image/tiff"],
      ["scan.TIF", ""],
      ["paint.bmp", "image/bmp"],
      ["new.jxl", "image/jxl"],
      ["new.jxl", ""],
      ["DSC_1.NEF", ""],
      ["DSC_1.dng", "image/x-adobe-dng"],
      ["DSC_1.CR3", "application/octet-stream"],
      ["DSC_1.NEF", "image/x-nikon-nef"],
      ["photo", "image/x-canon-cr2"],
      ["paint.bmp", "image/x-ms-bmp"],
      ["P1010001.ORI", ""],
      ["DSC_1.arw", ""],
      ["GOPR0123.GPR", ""],
      ["studio.fff", ""],
    ] as const)
      expect([name, refusalOf(name, type)]).toEqual([
        name,
        "5.2 MB. This type of picture can have up to 4 MB, because Nech cannot remove the place where it was made",
      ]);
    for (const type of ["image/svg+xml", ""])
      expect(refusalOf("plan.svg", type)).toBe(
        "5.2 MB. The limit for an SVG is 4 MB",
      );
    expect(refusalOf("run.gif", "image/gif", 4_000_000)).toBe("goes out");
    expect(refusalOf("IMG_1.HEIC", "image/heic", 26_214_401)).toBe(
      "26.3 MB. The limit is 25 MB",
    );
  });

  test("[control:large-page-library-words] the Library says its own limit, and names the chat only for a file that goes out there", () => {
    const wordsFor = (name: string, type: string, size: number) =>
      libraryFileRefusal(new File([new Uint8Array(size)], name, { type }));
    expect(wordsFor("film.mov", "video/quicktime", 4_000_000)).toBeNull();
    expect(wordsFor("empty.txt", "text/plain", 0)).toBe(
      "empty.txt is empty. Choose a different file.",
    );
    expect(wordsFor("film.mov", "video/quicktime", 18_000_000)).toBe(
      "film.mov has 18 MB. The Library takes files of up to 4 MB. Send it in a chat, which takes up to 25 MB.",
    );
    expect(wordsFor("IMG_1.jpg", "image/jpeg", 30_000_000)).toBe(
      "IMG_1.jpg has 30 MB. The Library takes files of up to 4 MB. Send it in a chat, which takes up to 25 MB.",
    );
    for (const [name, type, size, words] of [
      ["film.mov", "video/quicktime", 31_000_000, "film.mov has 31 MB."],
      ["run.gif", "image/gif", 6_000_000, "run.gif has 6 MB."],
    ] as const)
      expect(wordsFor(name, type, size)).toBe(
        `${words} The Library takes files of up to 4 MB. Choose a smaller file.`,
      );
  });

  test("[control:large-page-drawn] a BMP above 4 MB joins, because the browser makes a JPEG of it", () => {
    const paint = new File([new Uint8Array(5_200_000)], "paint.bmp", {
      type: "image/bmp",
    });
    expect(add([paint]).files[0]?.refusal).toBeNull();
  });

  test("[control:chat-files-said] a screen reader hears which files joined, and the reason for each one that did not", () => {
    const first = add([
      fileOf("one.csv"),
      fileOf("two.csv"),
      fileOf("big.mov", 31_000_000),
    ]);
    expect(addedWords([], first)).toBe(
      "2 files added. big.mov is not added. 31 MB. The limit is 25 MB.",
    );
    const more = add(
      Array.from({ length: 9 }, (_, index) => fileOf(`p${index}.jpg`)),
      { chosen: first.files },
    );
    expect(addedWords(first.files, more)).toBe(
      "8 files added. One message takes 10 files. 1 file is not here.",
    );
  });

  test("[control:chat-files-both-sources] one message takes 10 files, from the device and from the chat together", () => {
    expect(tooManyFilesWords(10)).toBeNull();
    expect(tooManyFilesWords(11)).toBe(
      "One message takes 10 files. Take one away first.",
    );
    expect(tooManyFilesWords(13)).toBe(
      "One message takes 10 files. Take 3 away first.",
    );
  });

  test("[control:chat-files-same] two files with the same name, size and time both join, because their content can differ", () => {
    const one = add([fileOf("report.csv")]);
    const both = add([fileOf("report.csv")], { chosen: one.files });
    expect(namesOf(both.files)).toEqual(["report.csv", "report.csv"]);
    expect(both.leftOutCount).toBe(0);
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
    isPrivate: channelLabel !== "#office",
  });

  test.each([
    [
      "a public channel",
      readersOf("#office", member("a", "human"), member("c", "agent")),
      "1 person and 1 AI in #office can read it. Everybody in the workspace can join.",
    ],
    [
      "a public channel with nobody else",
      readersOf("#office"),
      "Nobody else is here yet. Everybody in the workspace can join.",
    ],
    [
      "a private channel",
      readersOf(
        "#money",
        member("c", "agent"),
        member("d", "external_contact"),
      ),
      "1 AI with its person and 1 guest in #money can read it.",
    ],
    [
      "a private channel with nobody else",
      readersOf("#money"),
      "Nobody else is here yet.",
    ],
    [
      "a direct chat",
      readersOf(null, member("a", "human")),
      "1 person can read it.",
    ],
  ])(
    "[control:empty-chat-readers] %s says who can read a message",
    (_name, readers, words) => {
      expect(whoReads(readers)).toBe(words);
    },
  );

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
    expect(whoGetsFiles(readersOf(null, member("c", "agent")), 1)).toBe(
      "1 AI with its person gets 1 file",
    );
    expect(
      whoGetsFiles(
        readersOf("#money", member("c", "agent"), member("e", "agent")),
        2,
      ),
    ).toBe("2 AIs with their people in #money get 2 files");
    expect(whoSeesFiles(readersOf("#office", member("c", "agent")))).toBe(
      "1 AI sees them after you press Send",
    );
  });
});
