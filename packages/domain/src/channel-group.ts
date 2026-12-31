import { parseChannelGroupPath } from "@nech/contracts";
export { parseChannelGroupPath };

export function parseChannelGroupPrefix(input: string): string | null {
  const prefix = input.trim().replace(/\/$/, "");
  return prefix === prefix.trim() ? parseChannelGroupPath(prefix) : null;
}

export function channelGroupMatchesPrefix(
  groupPath: string | null,
  input: string,
): boolean {
  const prefix = parseChannelGroupPrefix(input);
  return (
    prefix !== null &&
    groupPath !== null &&
    (groupPath === prefix || groupPath.startsWith(prefix + "/"))
  );
}
