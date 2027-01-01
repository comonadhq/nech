const groupPath = /^[a-z0-9][a-z0-9-]{0,31}(\/[a-z0-9][a-z0-9-]{0,31}){0,2}$/;

export function parseChannelGroupPath(input: string): string | null {
  const path = input.trim();
  return path.length <= 64 && groupPath.test(path) ? path : null;
}
