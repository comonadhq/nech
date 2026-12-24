import { HangingCord } from "./cord-parts";

export function NoteCord() {
  return (
    <HangingCord
      look="docs-cord-cobalt"
      height={156}
      hang="M577 134H576C380 134 190 97 46 52"
      rise="M576 134C775 134 970 90 1100 34L1170 4"
      tip={{ x: 46, y: 52 }}
      angle={197.4}
    />
  );
}
