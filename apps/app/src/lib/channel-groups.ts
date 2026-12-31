import { parseChannelGroupPath } from "@nech/contracts";

export function invalidGroup(value: string) {
  return value.trim() !== "" && parseChannelGroupPath(value) === null;
}

export function groupChannels<
  T extends {
    readonly groupPath?: string | null;
    readonly unreadCount?: number;
  },
>(channels: readonly T[]) {
  const top: T[] = [];
  const buckets = new Map<string, T[]>();
  for (const channel of channels) {
    const path = channel.groupPath;
    if (!path) {
      top.push(channel);
      continue;
    }
    const items = buckets.get(path) ?? [];
    items.push(channel);
    buckets.set(path, items);
  }
  const groups = [...buckets]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([path, items]) => ({
      path,
      items,
      unread: items.reduce((sum, item) => sum + (item.unreadCount ?? 0), 0),
    }));
  return { top, groups };
}
