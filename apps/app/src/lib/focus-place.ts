export function isInField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea") !== null)
  );
}

const OPEN_POPUP =
  ':is([aria-haspopup], [role="combobox"])[aria-expanded="true"], :is([role="dialog"], [role="alertdialog"]):not([data-closed])';

export function hasOpenPopup(): boolean {
  return document.querySelector(OPEN_POPUP) !== null;
}
