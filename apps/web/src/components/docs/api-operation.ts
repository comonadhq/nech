import { REFERENCE } from "../../lib/reference.generated";

interface ApiRoute {
  readonly method: string;
  readonly path: string;
}

const METHODS = {
  delete: "DELETE",
  get: "GET",
  patch: "PATCH",
  post: "POST",
} as const;

function methodOf(key: string) {
  if (key === "delete" || key === "get" || key === "patch" || key === "post")
    return METHODS[key];
  throw new Error(`The reference has no name for the method ${key}`);
}

export const API_OPERATIONS = Object.entries(REFERENCE.openapi.paths).flatMap(
  ([path, methods]) =>
    Object.entries(methods).map(([key, operation]) => ({
      method: methodOf(key),
      path,
      operation,
    })),
);

export type ApiOperation = (typeof API_OPERATIONS)[number];

function operationAt(route: ApiRoute) {
  const operation = API_OPERATIONS.find(
    ({ method, path }) => method === route.method && path === route.path,
  )?.operation;
  if (operation === undefined)
    throw new Error(`The API has no ${route.method} ${route.path}`);
  return operation;
}

function textsAt(source: object, key: string): readonly string[] {
  const value: unknown = Reflect.get(source, key);
  return (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string",
  );
}

export function routeOfTool(tool: string): ApiRoute {
  const route = API_OPERATIONS.find(({ operation }) =>
    textsAt(operation, "x-nech-mcp-tool").includes(tool),
  );
  if (route === undefined) throw new Error(`No API route has the tool ${tool}`);
  return route;
}

function needsBearerToken(operation: object): boolean {
  const schemes: unknown = Reflect.get(operation, "security");
  return Array.isArray(schemes) && schemes.length > 0;
}

function operationAccess(operation: object): string {
  const access = textsAt(operation, "x-nech-access").join(", ");
  const roles = textsAt(operation, "x-nech-roles").join(", ");
  if (access !== "") return roles === "" ? access : `${access} (${roles})`;
  return needsBearerToken(operation) ? "bearer token" : "no bearer token";
}

export function routeAccess(route: ApiRoute): string {
  const operation = operationAt(route);
  const scopes = [
    ...textsAt(operation, "x-nech-scope"),
    ...textsAt(operation, "x-nech-also-requires"),
  ];
  const commandScopes =
    REFERENCE.cliOperations.find(
      ({ method, path }) => method === route.method && path === route.path,
    )?.scopes ?? [];
  return (
    (scopes.length > 0 ? scopes : commandScopes).join(", ") ||
    operationAccess(operation)
  );
}

const INTERNAL_NAME = /^\w+$/;

export function routeDescription(route: ApiRoute): string {
  return textsAt(operationAt(route), "description")
    .filter((text) => !INTERNAL_NAME.test(text))
    .join(" ");
}
