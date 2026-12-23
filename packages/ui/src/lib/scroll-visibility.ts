export function isElementVisibleInScrollAncestors(
  target: HTMLElement,
): boolean {
  const rect = target.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    return false;
  }
  let ancestor = target.parentElement;
  while (ancestor !== null) {
    const overflowY = getComputedStyle(ancestor).overflowY;
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "hidden"
    ) {
      const bounds = ancestor.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
        return false;
      }
    }
    ancestor = ancestor.parentElement;
  }
  return true;
}
