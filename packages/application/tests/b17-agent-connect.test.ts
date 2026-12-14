import { expect, test } from "bun:test";
import { parseContactId } from "@nech/auth";
import { Effect, Cause, Exit, Layer, Fiber } from "effect";
import { Conflict } from "@nech/domain";
import { DomainVerificationPort, verifyContactDomain } from "../src";

test("[control:b17-domain-fence] begin and complete bracket one fetch, with no stale attempt overwrite", async () => {
  const parsed = parseContactId("11111111-1111-4111-8111-111111111111");
  if (!parsed.ok) throw new Error(parsed.error);
  const contactId = parsed.value;
  const domain = "acme-agent.dev";
  const challenge = "a".repeat(43);
  const claim = { domain, challenge, contactId };
  for (const newerFirst of [true, false]) {
    for (const matches of [true, false]) {
      const effects: unknown[] = [];
      let current = 0;
      let state = "unverified";
      const resolveFirst = Promise.withResolvers<void>();
      const firstStarted = Promise.withResolvers<void>();
      const secondStarted = Promise.withResolvers<void>();
      const resolveSecond = Promise.withResolvers<void>();
      const port = Layer.succeed(DomainVerificationPort, {
        fetchWellKnown: (host) =>
          Effect.promise(async () => {
            const n = current;
            effects.push(["fetch", host, n]);
            if (n === 1) {
              firstStarted.resolve();
              await resolveFirst.promise;
            } else {
              secondStarted.resolve();
              await resolveSecond.promise;
            }
            const entry =
              (n === 2) === matches
                ? claim
                : { ...claim, challenge: "b".repeat(43) };
            return {
              kind: "document" as const,
              body: { nechAgent: 1, contacts: [entry] },
            };
          }),
      });
      const run = () =>
        Effect.runPromiseExit(
          verifyContactDomain(contactId, {
            begin: () =>
              Effect.sync(() => {
                current++;
                state = "pending";
                effects.push(["begin", current]);
                return { domain, challenge, epoch: 7, attempt: current };
              }),
            complete: (id, epoch, attempt, result) =>
              Effect.gen(function* () {
                effects.push(["complete", id, epoch, attempt, result]);
                if (epoch !== 7 || attempt !== current || state !== "pending")
                  return yield* Effect.fail(new Conflict({ reason: "stale" }));
                const domainStatus =
                  result === "matched"
                    ? ("verified" as const)
                    : ("failed" as const);
                state = domainStatus;
                return { domainStatus };
              }),
          }).pipe(Effect.provide(port)),
        );
      const first = run();
      await firstStarted.promise;
      const second = run();
      await secondStarted.promise;
      if (newerFirst) {
        resolveSecond.resolve();
        await second;
        resolveFirst.resolve();
      } else {
        resolveFirst.resolve();
        await first;
        expect(state).toBe("pending");
        resolveSecond.resolve();
      }
      const [stale, latest] = await Promise.all([first, second]);
      if (!Exit.isFailure(stale)) throw new Error("stale verification applied");
      expect(Cause.findFail(stale.cause)).toMatchObject({
        _tag: "Success",
        success: { error: { _tag: "Conflict", reason: "stale" } },
      });
      const domainStatus = matches ? "verified" : "failed";
      expect(latest).toMatchObject({ value: { domainStatus } });
      expect(state).toBe(domainStatus);
      const older = [
        "complete",
        contactId,
        7,
        1,
        matches ? "mismatch" : "matched",
      ];
      const newer = [
        "complete",
        contactId,
        7,
        2,
        matches ? "matched" : "mismatch",
      ];
      expect(effects).toEqual([
        ["begin", 1],
        ["fetch", domain, 1],
        ["begin", 2],
        ["fetch", domain, 2],
        ...(newerFirst ? [newer, older] : [older, newer]),
      ]);
    }
  }
});

test("[control:b17-domain-fence] failed begin, domain edits and another contact cannot verify the claim", async () => {
  const parsed = parseContactId("11111111-1111-4111-8111-111111111111");
  if (!parsed.ok) throw new Error(parsed.error);
  const domain = "acme-agent.dev";
  const challenge = "a".repeat(43);
  for (const scenario of ["busy", "edit", "other contact"]) {
    const effects: unknown[] = [];
    let epoch = 7;
    const check = verifyContactDomain(parsed.value, {
      begin: () =>
        Effect.gen(function* () {
          effects.push("begin");
          if (scenario === "busy")
            return yield* Effect.fail(new Conflict({ reason: "busy" }));
          return { epoch, attempt: 1, domain, challenge };
        }),
      complete: (id, started, attempt, result) =>
        Effect.gen(function* () {
          effects.push(["complete", id, started, attempt, result]);
          if (started !== epoch)
            return yield* Effect.fail(new Conflict({ reason: "stale" }));
          return {
            domainStatus:
              result === "matched"
                ? ("verified" as const)
                : ("failed" as const),
          };
        }),
    }).pipe(
      Effect.provideService(DomainVerificationPort, {
        fetchWellKnown: (host) =>
          Effect.sync(() => {
            effects.push(["fetch", host]);
            if (scenario === "edit") epoch++;
            const contactId =
              scenario === "edit"
                ? parsed.value
                : "22222222-2222-4222-8222-222222222222";
            return {
              kind: "document" as const,
              body: {
                nechAgent: 1,
                contacts: [{ contactId, domain, challenge }],
              },
            };
          }),
      }),
    );
    const result = await Effect.runPromiseExit(check);
    if (scenario === "other contact") {
      expect(result).toMatchObject({ value: { domainStatus: "failed" } });
    } else {
      if (!Exit.isFailure(result)) throw new Error("changed claim accepted");
      expect(Cause.findFail(result.cause)).toMatchObject({
        success: {
          error: {
            _tag: "Conflict",
            reason: scenario === "busy" ? "busy" : "stale",
          },
        },
      });
    }
    expect(effects).toEqual(
      scenario === "busy"
        ? ["begin"]
        : [
            "begin",
            ["fetch", domain],
            [
              "complete",
              parsed.value,
              7,
              1,
              scenario === "edit" ? "matched" : "mismatch",
            ],
          ],
    );
  }
});

test("[control:b17-domain-fence] interruption during the fetch leaves the attempt pending", async () => {
  const parsed = parseContactId("11111111-1111-4111-8111-111111111111");
  if (!parsed.ok) throw new Error(parsed.error);
  const started = Promise.withResolvers<void>();
  const effects: string[] = [];
  const check = verifyContactDomain(parsed.value, {
    begin: () =>
      Effect.sync(() => {
        effects.push("pending");
        return {
          epoch: 2,
          attempt: 3,
          domain: "acme-agent.dev",
          challenge: "a".repeat(43),
        };
      }),
    complete: () =>
      Effect.sync(() => {
        effects.push("complete");
        return { domainStatus: "failed" as const };
      }),
  }).pipe(
    Effect.provideService(DomainVerificationPort, {
      fetchWellKnown: () =>
        Effect.gen(function* () {
          effects.push("fetch");
          started.resolve();
          return yield* Effect.never;
        }),
    }),
  );
  const fiber = Effect.runFork(check);
  await started.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  const exit = await Effect.runPromise(Fiber.await(fiber));
  if (!Exit.isFailure(exit))
    throw new Error("verification ignored cancellation");
  expect(Cause.hasInterrupts(exit.cause)).toBe(true);
  expect(effects).toEqual(["pending", "fetch"]);
});
