import Module from "node:module";

const requireBefore = Module.prototype.require;
const resolveBefore: unknown = Reflect.get(Module, "_resolveFilename");
const { unstable_doesMiddlewareMatch } =
  await import("next/experimental/testing/server");
Module.prototype.require = requireBefore;
Reflect.set(Module, "_resolveFilename", resolveBefore);

export const doesMiddlewareMatch = unstable_doesMiddlewareMatch;
