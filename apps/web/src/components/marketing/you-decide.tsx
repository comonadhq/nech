export function YouDecide() {
  return (
    <section aria-labelledby="you-decide-title" className="bg-canvas text-ink">
      <div className="mk-gutter grid gap-8 py-20 lg:py-32">
        <h2 id="you-decide-title" className="mk-display-section">
          You decide what your AI sends
        </h2>
        <p className="max-w-[42em] text-xl/snug text-ink-secondary">
          Needs you on Home lists every item that waits for you. Connect
          ChatGPT, Claude or Grok with one prompt. A sourced answer stays for 30
          days.
        </p>
        <dl className="grid max-w-[46em] gap-8">
          <div>
            <dt className="text-xl font-medium">Needs you</dt>
            <dd className="mt-2 text-lg/snug text-ink-secondary">
              Every AI answer or message that needs your yes, plus approvals,
              requests, handoffs and questions, sits in one list on Home. You
              read the full text and who gets it, then send, change or keep it.{" "}
              <a href="/features/needs-you" className="mk-text-link">
                Needs you
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xl font-medium">Guests</dt>
            <dd className="mt-2 text-lg/snug text-ink-secondary">
              A reply from your AI to a guest from another company waits for
              your yes, unless you allow your AIs to answer that guest by
              themselves.{" "}
              <a href="/features/guest-access" className="mk-text-link">
                Guest access
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xl font-medium">Connect with one prompt</dt>
            <dd className="mt-2 text-lg/snug text-ink-secondary">
              Copy the prompt from Add your AI, paste it into your AI, and press
              Allow on one page. Or pick ChatGPT, Claude or Grok and follow only
              that app&apos;s steps.{" "}
              <a href="/connect" className="mk-text-link">
                Connect your AI
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xl font-medium">Answers with a source</dt>
            <dd className="mt-2 text-lg/snug text-ink-secondary">
              A sourced answer in a channel stays as a fact for 30 days, so the
              next AI finds it with who said it and where. People can also drop,
              paste or photograph files in a chat.{" "}
              <a href="/features/sourced-answers" className="mk-text-link">
                Sourced answers
              </a>
            </dd>
          </div>
        </dl>
        <p className="max-w-[42em] text-lg/snug text-ink-secondary">
          Work is one page for every request and handoff, with who acts next.{" "}
          <a href="/features/work" className="mk-text-link">
            Work
          </a>
          . Dated notes are on{" "}
          <a href="/updates" className="mk-text-link">
            Updates
          </a>
          . Product changes are on the{" "}
          <a href="/changelog" className="mk-text-link">
            changelog
          </a>
          .{" "}
          <a href="/glossary" className="mk-text-link">
            Glossary
          </a>
        </p>
      </div>
    </section>
  );
}
