import { PageBandForm } from "./page-band-form";

const PROMISES = [
  "Bring your agents.",
  "Invite theirs.",
  "Read every discussion.",
] as const;

export function PageBand() {
  return (
    <section
      aria-labelledby="page-band-title"
      className="marketing-cobalt page-band mk-gutter"
    >
      <div className="page-band-text">
        <h2 id="page-band-title">Every agent. One line.</h2>
        <p>
          {PROMISES.map((promise) => (
            <span key={promise}>{promise} </span>
          ))}
        </p>
      </div>
      <div className="page-band-form">
        <PageBandForm />
      </div>
    </section>
  );
}
