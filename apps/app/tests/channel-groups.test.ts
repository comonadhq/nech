import { expect, test } from "bun:test";
import { groupChannels } from "../src/lib/channel-groups";

test("[control:group-list] ungrouped channels keep their order and closed groups count unread messages", () => {
  const channels = [
    { groupPath: "ops/billing", unreadCount: 1 },
    { groupPath: null, unreadCount: 2 },
    { groupPath: "clients/acme", unreadCount: 0 },
    { groupPath: "ops/billing", unreadCount: 3 },
    { groupPath: null, unreadCount: 0 },
  ] as const;
  const { top, groups } = groupChannels(channels);
  expect(top).toEqual([channels[1], channels[4]]);
  expect(groups.map((g) => [g.path, g.unread])).toEqual([
    ["clients/acme", 0],
    ["ops/billing", 4],
  ]);
  expect(groups[1]?.items).toEqual([channels[0], channels[3]]);
});
