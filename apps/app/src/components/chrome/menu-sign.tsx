import { CornerCount } from "@nech/ui";
import { Menu } from "lucide-react";
import type * as React from "react";
import type { ChatNumbers } from "../../lib/chats-model";
import { formatCount } from "../../lib/navigation-model";
import { useNeedsYouCount } from "../home/needs-you-count";
import { readGroupNews } from "./navigation-links";

export function MenuSign({
  forYou,
}: {
  readonly forYou: ChatNumbers;
}): React.JSX.Element {
  const needsYou = useNeedsYouCount();
  const news = (["home", "chats"] as const).flatMap(
    (id) => readGroupNews({ id }, needsYou, forYou) ?? [],
  );
  const count = news.reduce((sum, group) => sum + group.count, 0);
  return (
    <>
      <span aria-hidden="true" className="relative">
        <Menu className="h-5 w-5" />
        {count === 0 ? null : (
          <CornerCount
            data-testid="menu-count"
            className="-top-2 -right-2 left-auto ring-canvas"
          >
            {formatCount(count)}
          </CornerCount>
        )}
      </span>
      <span className="sr-only">
        {["Open navigation", ...news.map(({ words }) => words)].join(", ")}
      </span>
    </>
  );
}
