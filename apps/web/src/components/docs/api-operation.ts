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

export function operationAccess(operation: object): string {
  const scopes = [
    ...textsAt(operation, "x-nech-scope"),
    ...textsAt(operation, "x-nech-also-requires"),
  ];
  if (scopes.length > 0) return scopes.join(", ");
  const access = textsAt(operation, "x-nech-access").join(", ");
  const roles = textsAt(operation, "x-nech-roles").join(", ");
  if (access !== "") return roles === "" ? access : `${access} (${roles})`;
  return signInSchemes(operation).join(", ") || "no bearer token";
}

export function operationDescription(operation: object): string {
  return textsAt(operation, "description").join(" ");
}
