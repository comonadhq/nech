import { READY_AFTER_MS } from "../../lib/decision-guard";

const LATE_CLICK_REACH_PX = 24;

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
    window.removeEventListener("mousedown", ignore, true);
    window.removeEventListener("click", ignore, true);
  };
  const timer = setTimeout(stop, READY_AFTER_MS);
  window.addEventListener("mousedown", ignore, true);
  window.addEventListener("click", ignore, true);
  return stop;
}

export function endWithNextKey(stop: () => void): void {
  window.addEventListener("keydown", stop, { capture: true, once: true });
}

export function closeWithOnePress(
  press: PressPlace & { readonly detail: number },
  close: () => void,
): void {
  if (press.detail > 0) endWithNextKey(ignoreLateClicks(press));
  close();
}
