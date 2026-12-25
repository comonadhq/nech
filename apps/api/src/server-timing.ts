import { AsyncLocalStorage } from "node:async_hooks";
import type { StatementTimer } from "@nech/db";
import type { MiddlewareHandler } from "hono";
import { isHumanRequest } from "./auth";

export const READS_WITH_TIMING = ["/v1/me/workspaces", "/v1/workspace-shell"];

interface StatementTimes {
  count: number;
  waitedMs: number;
}

const statementsOfRead = new AsyncLocalStorage<StatementTimes>();

export const timeStatement: StatementTimer = () => {
  const times = statementsOfRead.getStore();
  const startedAt = performance.now();
  return () => {
    if (times === undefined) return;
    times.count += 1;
    times.waitedMs += performance.now() - startedAt;
  };
};

export const sendServerTiming: MiddlewareHandler = async (c, next) => {
  const statements: StatementTimes = { count: 0, waitedMs: 0 };
  const startedAt = performance.now();
  const processorBefore = process.cpuUsage();
  await statementsOfRead.run(statements, next);
  if (c.res.status !== 200 || !isHumanRequest(c.req.raw.headers)) return;
  const processor = process.cpuUsage(processorBefore);
  c.header(
    "Server-Timing",
    [
      `total;dur=${(performance.now() - startedAt).toFixed(1)}`,
      `processor;dur=${((processor.user + processor.system) / 1000).toFixed(1)}`,
      ...(statements.count === 0
        ? []
        : [
            `database;dur=${statements.waitedMs.toFixed(1)};desc="${statements.count}"`,
          ]),
    ].join(", "),
  );
};
