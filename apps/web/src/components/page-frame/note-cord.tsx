import { BrassSocket, CordPath, CordPlug } from "./cord-parts";

const HANG = "M577 134H576C380 134 190 97 46 52";
const RISE = "M576 134C775 134 970 90 1100 34L1170 4";
const TIP = { x: 46, y: 52 };

export function NoteCord() {
  return (
    <div aria-hidden="true" className="note-cord docs-cord-cobalt">
      <svg
        viewBox="576 0 524 156"
        preserveAspectRatio="none"
        className="note-cord-rise"
      >
        <CordPath d={RISE} />
      </svg>
      <svg viewBox="0 0 576 156" className="note-cord-hang">
        <BrassSocket center={TIP} radius={46} />
        <CordPath d={HANG} />
        <CordPlug tip={TIP} angle={197.4} width={24} />
      </svg>
    </div>
  );
}
