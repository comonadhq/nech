import { READY_AFTER_MS } from "../../lib/decision-guard";
import { isInField } from "../../lib/focus-place";

const LATE_CLICK_REACH_PX = 24;
const EVENTS_OF_A_PRESS = ["pointerdown", "mousedown", "click"] as const;

export type PressPlace = Pick<MouseEvent, "clientX" | "clientY">;

function isSamePlace(one: PressPlace | null, other: PressPlace): boolean {
  return (
    one !== null &&
    Math.hypot(one.clientX - other.clientX, one.clientY - other.clientY) <=
      LATE_CLICK_REACH_PX
  );
}

export function ignoreLateClicks(
  pressedAt: PressPlace | null,
  isMeant: (place: PressPlace) => boolean = () => false,
): () => void {
  const ignore = (event: MouseEvent) => {
    if (!isSamePlace(pressedAt, event) || isMeant(event)) {
      if (event.type === "mousedown") stop();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const stop = () => {
    clearTimeout(timer);
    for (const type of EVENTS_OF_A_PRESS)
      window.removeEventListener(type, ignore, true);
  };
  const timer = setTimeout(stop, READY_AFTER_MS);
  for (const type of EVENTS_OF_A_PRESS)
    window.addEventListener(type, ignore, true);
  return stop;
}

export function endWithNextKey(stop: () => void): void {
  window.addEventListener("keydown", stop, { capture: true, once: true });
}

export function ignoreLateKeys({ detail }: { readonly detail: number }): void {
  if (detail > 0) return;
  const ignore = (event: KeyboardEvent) => {
    const isPress =
      event.key === "Enter" || (event.key === " " && !isInField(event.target));
    if (!isPress) return stop();
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) return;
    clearTimeout(timer);
    timer = setTimeout(stop, READY_AFTER_MS);
  };
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("keydown", ignore, true);
  };
  let timer = setTimeout(stop, READY_AFTER_MS);
  window.addEventListener("keydown", ignore, true);
}

type Press = PressPlace & { readonly detail: number };

export function pressOnce(press: Press, act: () => void): void {
  ignoreLateKeys(press);
  closeWithOnePress(press, act);
}

export function closeWithOnePress(press: Press, close: () => void): void {
  if (press.detail > 0) endWithNextKey(ignoreLateClicks(press));
  close();
}
