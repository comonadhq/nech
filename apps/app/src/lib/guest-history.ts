export function mergeGuestMessages<
  T extends { readonly id: string; readonly sequence: string },
>(previous: readonly T[], incoming: readonly T[]): readonly T[] {
  const byId = new Map(
    [...previous, ...incoming].map((message) => [message.id, message]),
  );
  const bySequence = new Map(
    Array.from(byId.values(), (message) => [message.sequence, message]),
  );
  return Array.from(bySequence.values()).sort((a, b) =>
    Number(BigInt(a.sequence) - BigInt(b.sequence)),
  );
}

export interface FeedPosition {
  readonly top: number;
  readonly height: number;
  readonly atBottom: boolean;
}
export function feedTop(position: FeedPosition, height: number): number {
  return position.atBottom ? height : position.top + height - position.height;
}
