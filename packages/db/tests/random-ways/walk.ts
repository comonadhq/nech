import type { TransactionSql } from "postgres";
import { canRead, deletedNow, findBreaches, newestOf } from "./law";
import { readRows, readWhatGuestsSee, type Rows } from "./rows";
import { randomFrom, type Place, type Scene } from "./scene";
import { STEPS, startScene } from "./steps";

export interface Breach {
  readonly seed: number;
  readonly steps: readonly string[];
  readonly law: readonly string[];
}

interface Walked {
  readonly breach: Breach | null;
  readonly written: number;
  readonly onlyFiles: number;
  readonly closedFiles: number;
  readonly keptBy: readonly string[];
}

export async function walk(
  tx: TransactionSql,
  place: Place,
  seed: number,
  length: number,
): Promise<Walked> {
  const scene: Scene = {
    tx,
    place,
    random: randomFrom(seed),
    approvedTexts: new Map(),
    refusedTexts: new Set(),
    calls: [],
    rows: await readRows(tx, place.workspaceId),
  };
  const whole = STEPS.reduce((sum, { weight }) => sum + weight, 0);
  const steps: string[] = await startScene(scene);
  scene.rows = await readRows(tx, place.workspaceId);
  const keptBy: string[] = [];
  const last = steps.length + length;
  while (steps.length < last) {
    let point = scene.random.next() * whole;
    const told = await STEPS.find(({ weight }) => (point -= weight) < 0)?.take(
      scene,
    );
    if (told === undefined || told === null) continue;
    steps.push(told);
    const before = scene.rows;
    scene.rows = await readRows(tx, place.workspaceId);
    keptBy.push(...findOnlyUses(before, scene));
    const ais = [place.claude.id, place.codex.id];
    const law = ais.flatMap((ai) =>
      findBreaches({
        before,
        now: scene.rows,
        ai,
        ais: new Set(ais),
        owner: place.alice.id,
        directChats: new Set([place.directChat]),
        approvedTexts: scene.approvedTexts,
        refusedTexts: scene.refusedTexts,
      }),
    );
    if (law.length > 0)
      return { breach: { seed, steps, law }, keptBy, ...countOf(scene) };
  }
  const { members, messages } = scene.rows;
  const mine = members
    .filter(({ isGuest }) => isGuest)
    .flatMap((guest) =>
      messages
        .filter(
          (message) =>
            message.kind !== "approval_request" &&
            message.chat === guest.chat &&
            canRead(scene.rows, guest, message),
        )
        .map(({ id }) => `${guest.id} ${id}`),
    )
    .sort();
  const real = [...(await readWhatGuestsSee(tx, place.workspaceId))].sort();
  const wrong = [
    ...mine
      .filter((pair) => !real.includes(pair))
      .map((pair) => `only the check shows ${pair}`),
    ...real
      .filter((pair) => !mine.includes(pair))
      .map((pair) => `only the app shows ${pair}`),
  ];
  if (wrong.length > 0)
    return { breach: { seed, steps, law: wrong }, keptBy, ...countOf(scene) };
  return { breach: null, keptBy, ...countOf(scene) };
}

const findOnlyUses = (before: Rows, { rows }: Scene) =>
  deletedNow(before, rows).flatMap(({ by, files }) =>
    rows.files
      .filter(({ id }) => files?.includes(id))
      .flatMap((file) => {
        const versions = rows.files.filter(
          ({ artefact }) => artefact === file.artefact,
        );
        const uses = [...new Set(versions.flatMap((version) => version.uses))];
        const isOnlyThis =
          file.isOpen &&
          newestOf(rows.files, file)?.id === file.id &&
          versions.every((version) => version.by === by);
        return isOnlyThis && uses.length === 1 ? uses : [];
      }),
  );

const countOf = ({ rows, place }: Scene) => ({
  written: rows.messages.filter(({ by }) => by === place.claude.id).length,
  onlyFiles: rows.messages.filter(
    ({ by, text, files }) =>
      by === place.claude.id && text === "" && files !== null,
  ).length,
  closedFiles: rows.files.filter(({ isOpen }) => !isOpen).length,
});
