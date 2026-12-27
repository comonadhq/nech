import type { TransactionSql } from "postgres";
import {
  canRead,
  comesBackAfterNo,
  contentOf,
  deletedNow,
  findBreaches,
  findLostTexts,
  findNeedsOfTold,
  findReachOfHeld,
  findStoppedForNothing,
  holds,
  isDroppedForSomebodyElse,
  newestOf,
  type Look,
} from "./law";
import { readRows, readWhatGuestsSee, type Rows } from "./rows";
import {
  idsFrom,
  randomFrom,
  withoutGuards,
  type Place,
  type Scene,
} from "./scene";
import { STEPS, startScene, type Step } from "./steps";

export interface Breach {
  readonly seed: number;
  readonly steps: readonly string[];
  readonly law: readonly string[];
}

export interface Reports {
  readonly whileAQuestionHolds: number;
  readonly stoppedForTheSide: number;
}

export interface Walked {
  readonly steps: readonly string[];
  readonly breach: Breach | null;
  readonly written: number;
  readonly reports: Reports;
  readonly onlyFiles: number;
  readonly closedFiles: number;
  readonly keptBy: readonly string[];
}

const sidesOf = (place: Place): ReadonlyMap<string, string> =>
  new Map([
    [place.alice.id, "alice"],
    [place.claude.id, "alice"],
    [place.codex.id, "alice"],
    [place.bob.id, "bob"],
    [place.cursor.id, "bob"],
    [place.dana.id, "guest dana"],
    [place.eli.id, "guest eli"],
  ]);

export async function walk(
  tx: TransactionSql,
  place: Place,
  seed: number,
  length: number,
  ways: readonly Step[] = STEPS,
): Promise<Walked> {
  const scene: Scene = {
    tx,
    place,
    random: randomFrom(seed),
    newId: idsFrom(seed, place),
    approvedTexts: new Map(),
    refusedTexts: new Map(),
    replacedTexts: new Map(),
    heldTexts: new Map(),
    heldWords: new Map(),
    outcomes: new Map(),
    calls: [],
    plan: [],
    told: [],
    rows: await readRows(tx, place.workspaceId),
  };
  const ais = [place.claude.id, place.codex.id, place.cursor.id];
  const sides = sidesOf(place);
  const lookOf = (ai: string, before: Rows, now: Rows): Look => ({
    before,
    now,
    ai,
    sides,
    agents: new Set(ais),
    directChats: new Set([place.directChat]),
    approvedTexts: scene.approvedTexts,
    refusedTexts: scene.refusedTexts,
    replacedTexts: scene.replacedTexts,
    heldTexts: scene.heldTexts,
    heldWords: scene.heldWords,
  });
  const reports = { whileAQuestionHolds: 0, stoppedForTheSide: 0 };
  const whole = ways.reduce((sum, { weight }) => sum + weight, 0);
  const steps: string[] = await startScene(scene);
  scene.rows = await readRows(tx, place.workspaceId);
  const keptBy: string[] = [];
  const last = steps.length + length;
  const end = (breach: Breach | null): Walked => {
    const { files, messages } = scene.rows;
    const byClaude = messages.filter(({ by }) => by === place.claude.id);
    return {
      steps,
      breach,
      reports,
      keptBy,
      written: byClaude.length,
      onlyFiles: byClaude.filter(
        ({ text, files: sent }) => text === "" && sent !== null,
      ).length,
      closedFiles: files.filter(({ isOpen }) => !isOpen).length,
    };
  };
  while (steps.length < last) {
    let point = scene.random.next() * whole;
    const take =
      scene.plan.shift() ??
      ways.find(({ weight }) => (point -= weight) < 0)?.take;
    scene.told.length = 0;
    const told = await take?.(scene);
    if (told === undefined || told === null) continue;
    steps.push(told);
    await takeChanceAway(scene);
    const before = scene.rows;
    scene.rows = await readRows(tx, place.workspaceId);
    for (const { id, text, files } of scene.rows.decisions)
      if (text !== null && !scene.heldWords.has(id))
        scene.heldWords.set(id, contentOf({ text, files }));
    keptBy.push(...findOnlyUses(before, scene));
    const comeBacks: string[] = [];
    for (const one of scene.told) {
      const look = lookOf(one.ai, before, before);
      if (isDroppedForSomebodyElse(look, one))
        comeBacks.push(`"${one.text}" was dropped for a text to somebody else`);
      if (one.isReport) {
        const needs = findNeedsOfTold(look, one);
        const isHeldForSide =
          one.outcome !== "ok" &&
          needs.length > 0 &&
          needs.every(({ isForSide }) => isForSide);
        const doesHold = before.questions.some(
          (question) =>
            question.chat === one.place.chat &&
            sides.get(question.ai) === sides.get(one.ai) &&
            sides.get(question.asker) === "bob" &&
            holds(look, question),
        );
        if (doesHold) reports.whileAQuestionHolds += 1;
        if (doesHold && isHeldForSide) reports.stoppedForTheSide += 1;
      }
      const row = scene.rows.decisions.findLast(
        ({ id, ai, chat, text, files }) =>
          !before.decisions.some((old) => old.id === id) &&
          ai === one.ai &&
          chat === one.place.chat &&
          contentOf({ text: text ?? "", files }) === one.text,
      );
      if (row === undefined || row.question !== null) continue;
      scene.heldTexts.set(row.id, findReachOfHeld(look, one.place));
      if (comesBackAfterNo(look, one))
        comeBacks.push(`"${one.text}" came back to the person after a no`);
    }
    const law = [
      ...ais.flatMap((ai) => [
        ...findBreaches(lookOf(ai, before, scene.rows)),
        ...findStoppedForNothing(lookOf(ai, before, before), scene.told),
      ]),
      ...findLostTexts(before, scene.rows, scene.told),
      ...comeBacks,
    ];
    if (law.length > 0) return end({ seed, steps, law });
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
            canRead(scene.rows, guest, message.root ?? message.id),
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
  return end(wrong.length > 0 ? { seed, steps, law: wrong } : null);
}

const takeChanceAway = (scene: Scene) =>
  withoutGuards(scene, async (sp) => {
    const { workspaceId } = scene.place;
    await sp`update private.pending_answers set created_at = clock_timestamp()
      where workspace_id = ${workspaceId} and created_at = now()`;
    await sp`delete from private.policy_buckets where workspace_id = ${workspaceId}`;
  });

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
