import { HangingCord } from "./cord-parts";

export function UnpluggedCord() {
  return (
    <HangingCord
      look="note-cord-unplugged docs-cord-signal"
      height={240}
      hang="M577 212H576C420 212 280 200 164 108"
      rise="M576 212C775 212 970 160 1100 50L1170 -9"
      tip={{ x: 164, y: 108 }}
      angle={218.4}
    />
  );
}
