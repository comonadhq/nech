import { HangingCord, PLUGGED_END } from "./cord-parts";

export function NoteCord() {
  return (
    <HangingCord
      {...PLUGGED_END}
      look="docs-cord-cobalt"
      rise="M576 134C775 134 970 90 1100 34L1170 4"
    />
  );
}
