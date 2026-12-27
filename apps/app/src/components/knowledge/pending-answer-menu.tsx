"use client";

import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@nech/ui";
import { MoreHorizontal } from "lucide-react";
import * as React from "react";
import { closeWithOnePress, ignoreLateKeys } from "../list-page/late-clicks";
import type { PressCheck } from "../use-press-check";

export interface AnswerChoice {
  readonly name: string;
  readonly isOff: boolean;
  readonly run: () => void;
}

export function PendingAnswerMenu({
  choices,
  whyOff,
  press,
}: {
  readonly choices: readonly AnswerChoice[];
  readonly whyOff: string;
  readonly press: PressCheck;
}): React.JSX.Element {
  const whyId = React.useId();
  const why = choices.some(({ isOff }) => isOff) ? whyOff : "";
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="lg"
            variant="secondary"
            aria-label="More actions"
            onClick={ignoreLateKeys}
            className="ml-auto hidden h-auto min-h-10 px-3.5 @max-[40rem]/page:inline-flex"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </Button>
        }
      />
      <MenuContent side="top" align="end">
        {why === "" ? null : (
          <p id={whyId} className="px-2.5 py-1.5 text-xs text-ink-secondary">
            {why}
          </p>
        )}
        {choices.map(({ name, isOff, run }) => (
          <MenuItem
            key={name}
            disabled={isOff}
            aria-describedby={isOff && why !== "" ? whyId : undefined}
            onSelect={(event, { source }) => {
              if (!press.isMeant({ detail: source === "keyboard" ? 0 : 1 }))
                return;
              if (event instanceof MouseEvent) closeWithOnePress(event, run);
              else run();
            }}
          >
            {name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
