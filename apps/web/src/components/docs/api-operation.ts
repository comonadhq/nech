import { REFERENCE } from "../../lib/reference.generated";

interface ApiRoute {
  readonly method: string;
  readonly path: string;
}

export const API_OPERATIONS = Object.entries(REFERENCE.openapi.paths).flatMap(
  ([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({
      method: method.toUpperCase(),
      path,
      operation,
    })),
);

function textsAt(source: object, key: string): readonly string[] {
  const value: unknown = Reflect.get(source, key);
  return (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string",
  );
}

function signInSchemes(operation: object): readonly string[] {
  const schemes: unknown = Reflect.get(operation, "security");
  return Array.isArray(schemes)
    ? schemes.flatMap((scheme: unknown) =>
        typeof scheme === "object" && scheme !== null
          ? Object.keys(scheme)
          : [],
      )
    : [];
}

function operationAccess(operation: object): string {
  const access = textsAt(operation, "x-nech-access").join(", ");
  const roles = textsAt(operation, "x-nech-roles").join(", ");
  if (access !== "") return roles === "" ? access : `${access} (${roles})`;
  return signInSchemes(operation).join(", ") || "no bearer token";
}

export function routeAccess(route: ApiRoute): string {
  const isRoute = ({ method, path }: ApiRoute) =>
    method === route.method && path === route.path;
  const operation = API_OPERATIONS.find(isRoute)?.operation;
  if (operation === undefined)
    throw new Error(`The API has no ${route.method} ${route.path}`);
  const scopes = [
    ...textsAt(operation, "x-nech-scope"),
    ...textsAt(operation, "x-nech-also-requires"),
  ];
  const commandScopes = REFERENCE.cliOperations.find(isRoute)?.scopes ?? [];
  return (
    (scopes.length > 0 ? scopes : commandScopes).join(", ") ||
    operationAccess(operation)
  );
}

export function operationDescription(operation: object): string {
  return textsAt(operation, "description").join(" ");
}
