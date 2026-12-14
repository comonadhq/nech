import { expect, test } from "bun:test";
import {
  beginDomainVerificationInTx,
  completeDomainVerificationInTx,
  getContactSelfInTx,
  setContactDomainInTx,
} from "@nech/db";
import { fixture, must } from "./b17-schema-counts.test";

test("[control:b17-domain-attempt] expiry, cooldown, domain edits and opposite completions preserve only the current attempt", () =>
  fixture(async (f) => {
    const at = (seconds: number) =>
      new Date(Date.UTC(2026, 11, 16, 0, 0, seconds));
    for (const seconds of [9, 10, 29, 30]) {
      for (const completed of [false, true]) {
        const c = await f.joinContact();
        const { epoch, attempt } = must(
          await f.run((tx) => beginDomainVerificationInTx(tx, c.id, at(0))),
        );
        if (completed)
          expect(
            must(
              await f.run((tx) =>
                completeDomainVerificationInTx(
                  tx,
                  c.id,
                  epoch,
                  attempt,
                  "matched",
                  at(1),
                ),
              ),
            ),
          ).toEqual({ domainStatus: "verified" });
        const next = await f.run((tx) =>
          beginDomainVerificationInTx(tx, c.id, at(seconds)),
        );
        expect(next.ok ? next.value.attempt : next.error.reason).toBe(
          completed
            ? seconds < 10
              ? "throttled"
              : 2
            : seconds < 30
              ? "busy"
              : 2,
        );
      }
    }
    for (const latestFirst of [false, true]) {
      const c = await f.joinContact();
      const start = async (seconds: number) =>
        must(
          await f.run((tx) =>
            beginDomainVerificationInTx(tx, c.id, at(seconds)),
          ),
        );
      const finish = (
        { epoch, attempt }: { epoch: number; attempt: number },
        result: "matched" | "mismatch",
        seconds = 31,
      ) =>
        f.run((tx) =>
          completeDomainVerificationInTx(
            tx,
            c.id,
            epoch,
            attempt,
            result,
            at(seconds),
          ),
        );
      const first = await start(0),
        second = await start(30);
      const stale = {
        ok: false,
        error: { _tag: "Conflict", reason: "stale" },
      } as const;
      const old = async () =>
        expect(await finish(first, "mismatch")).toEqual(stale);
      if (!latestFirst) await old();
      expect(must(await finish(second, "matched"))).toEqual({
        domainStatus: "verified",
      });
      if (latestFirst) await old();
      expect(await finish(second, "mismatch")).toEqual(stale);
      expect(must(await f.run(getContactSelfInTx, c.principal))).toMatchObject({
        domainStatus: "verified",
        domain: first.domain,
        domainChallenge: first.challenge,
        webhook: null,
      });
      const pending = await start(60);
      const challenge = "b".repeat(43);
      expect(
        must(
          await f.run(
            (tx) => setContactDomainInTx(tx, "new.acme-agent.dev", challenge),
            c.principal,
          ),
        ),
      ).toBe("updated");
      const changed = await start(61);
      expect(changed).toEqual({
        epoch: first.epoch + 1,
        attempt: 1,
        challenge,
        domain: "new.acme-agent.dev",
      });
      expect(await finish(pending, "matched", 62)).toEqual(stale);
      expect(must(await finish(changed, "mismatch", 63))).toEqual({
        domainStatus: "failed",
      });
      expect(
        must(
          await f.run(
            (tx) => setContactDomainInTx(tx, null, null),
            c.principal,
          ),
        ),
      ).toBe("updated");
      expect(
        await f.run((tx) => beginDomainVerificationInTx(tx, c.id, at(100))),
      ).toMatchObject({ ok: false, error: { reason: "no_domain" } });
    }
  }));
