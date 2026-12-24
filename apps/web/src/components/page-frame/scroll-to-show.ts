interface Span {
  readonly top: number;
  readonly bottom: number;
}

const SPACE_PX = 48;

export function scrollToShow(
  scrollTop: number,
  entry: Span,
  view: Span,
): number {
  const above = view.top - (entry.top - SPACE_PX);
  const below = entry.bottom + SPACE_PX - view.bottom;
  if (above > 0) return Math.max(0, scrollTop - above);
  return below > 0 ? scrollTop + below : scrollTop;
}
