import type { TransactionSql } from "postgres";
import { findBreaches } from "./law";
import { readRows } from "./rows";
import { randomFrom, type Place, type Scene } from "./scene";
import { STEPS, startScene } from "./steps";

export interface Breach {
  readonly seed: number;
  readonly steps: readonly string[];
  readonly law: readonly string[];
}

export async function walk(
  tx: TransactionSql,
  place: Place,
  seed: number,
  length: number,
): Promise<{ readonly breach: Breach | null; readonly written: number }> {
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
    const law = findBreaches({
      before,
      now: scene.rows,
      ai: place.claude.id,
      owner: place.alice.id,
      directChats: new Set([place.directChat]),
      approvedTexts: scene.approvedTexts,
      refusedTexts: scene.refusedTexts,
    });
    if (law.length > 0)
      return { breach: { seed, steps, law }, written: countWritten(scene) };
  }
  return { breach: null, written: countWritten(scene) };
}

const countWritten = ({ rows, place }: Scene) =>
  rows.messages.filter(({ by }) => by === place.claude.id).length;
