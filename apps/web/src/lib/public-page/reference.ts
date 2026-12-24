export const OPENAPI_FILE = "https://api.nech.ai/openapi.json";

export function schemaCode(value: object): string {
  return JSON.stringify(value, null, 2);
}

export function schemaNote(leftToOpenApi: readonly string[]): string | null {
  if (leftToOpenApi.length === 0) return null;
  const left = leftToOpenApi.map(
    (status) => `The schema of the \`${status}\` response is long.`,
  );
  return `${left.join(" ")} Read it in the [OpenAPI file](${OPENAPI_FILE}).`;
}
