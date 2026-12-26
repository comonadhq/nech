import { CornerCount } from "@nech/ui";
import { Menu } from "lucide-react";
import type * as React from "react";
import { describeForYou, type ChatNumbers } from "../../lib/chats-model";
import { formatCount } from "../../lib/navigation-model";

export function MenuSign({
  forYou,
}: {
  readonly forYou: ChatNumbers;
}): React.JSX.Element {
  const count = forYou.mentions + forYou.directMessages;
  return (
    <>
      <span aria-hidden="true" className="relative">
        <Menu className="h-5 w-5" />
        {count === 0 ? null : (
          <CornerCount
            data-testid="menu-chats-count"
            className="-top-2 -right-2 left-auto ring-canvas"
          >
            {formatCount(count)}
          </CornerCount>
        )}
      </span>
      <span className="sr-only">
        {count === 0
          ? "Open navigation"
          : `Open navigation, ${describeForYou(forYou)}`}
      </span>
    </>
  );
}
