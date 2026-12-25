export const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const HOURS_IN_WORDS = 48;

export function formatAge(ageMs: number): string {
  if (ageMs < MINUTE_MS) return "now";
  if (ageMs < HOUR_MS) return `${Math.floor(ageMs / MINUTE_MS)} min`;
  const hours = Math.floor(ageMs / HOUR_MS);
  return hours < HOURS_IN_WORDS ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

export function formatAgo(ageMs: number): string {
  return ageMs < MINUTE_MS ? "now" : `${formatAge(ageMs)} ago`;
}
