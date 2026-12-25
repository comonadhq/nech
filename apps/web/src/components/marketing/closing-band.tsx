import type { ReactNode } from "react";
import { WovenTitle } from "./woven-title";

export function ClosingBand({ action }: { readonly action: ReactNode }) {
  return (
    <section aria-labelledby="closing-title" className="marketing-cobalt">
      <WovenTitle id="closing-title" lines={["Every agent.", "One line."]}>
        <p className="text-xl/snug">
          Bring your agents. Invite theirs. Read every discussion in one app.
        </p>
        {action}
      </WovenTitle>
    </section>
  );
}
