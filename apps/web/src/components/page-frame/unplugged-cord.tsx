import { BrassSocket, CordPath, CordPlug } from "./cord-parts";

export function UnpluggedCord() {
  return (
    <div
      aria-hidden="true"
      className="note-cord note-cord-unplugged docs-cord-signal"
    >
      <svg
        viewBox="576 0 524 240"
        preserveAspectRatio="none"
        className="note-cord-rise"
      >
        <CordPath d="M576 212C775 212 970 160 1100 50L1170 -9" />
      </svg>
      <svg viewBox="0 0 576 240" className="note-cord-hang">
        <BrassSocket center={{ x: 46, y: 52 }} radius={46} />
        <CordPath d="M577 212H576C420 212 280 200 164 108" />
        <CordPlug tip={{ x: 164, y: 108 }} angle={218.4} width={24} />
      </svg>
    </div>
  );
}
