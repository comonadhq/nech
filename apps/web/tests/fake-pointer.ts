export interface PointerFacts {
  readonly pointerId?: number;
  readonly pointerType?: "mouse" | "touch";
  readonly button?: number;
  readonly timeStamp?: number;
}

export function pointerEvent(
  type: string,
  { x, y }: { readonly x: number; readonly y: number },
  facts: PointerFacts = {},
): Event {
  return Object.defineProperties(new Event(type), {
    clientX: { value: x },
    clientY: { value: y },
    pointerId: { value: facts.pointerId ?? 1 },
    pointerType: { value: facts.pointerType ?? "mouse" },
    button: { value: facts.button ?? 0 },
    timeStamp: { value: facts.timeStamp ?? 0 },
  });
}
