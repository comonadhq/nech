import { PluggedCord } from "./cord-parts";

export function NoteCord() {
  return (
    <PluggedCord
      curve="M0 52Q500 230.7 1000 20"
      ends={["note-cord-near-end"]}
    />
  );
}
