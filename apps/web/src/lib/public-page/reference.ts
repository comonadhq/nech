import type {
  ParameterSchema,
  ReferenceEntry,
  RouteOperation,
} from "../../content/public-document";
import type { Line, ReadRow } from "./read";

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

export interface RoutePart {
  readonly title: "Body" | "Responses";
  readonly detail: string;
}

export function routeParts(
  operation: RouteOperation,
): readonly (RoutePart & { readonly value: object })[] {
  const { requestBody, responses } = operation;
  return [
    ...(requestBody === undefined
      ? []
      : [
          {
            title: "Body" as const,
            detail: Object.keys(requestBody.content).join(", "),
            value: requestBody,
          },
        ]),
    {
      title: "Responses",
      detail: Object.keys(responses).join(", "),
      value: responses,
    },
  ];
}

export function shownCodes(
  schema: ReferenceEntry["schema"],
): readonly string[] {
  switch (schema.kind) {
    case "page":
      return [];
    case "inline":
      return [schemaCode(schema.value)];
    case "operation":
      return routeParts(schema.value).map(({ value }) => schemaCode(value));
    default:
      return schema satisfies never;
  }
}

export function partLabel(title: RoutePart["title"], route: string): string {
  return `${title} of ${route}`;
}

export function operationLine({
  operationId,
  "x-nech-mcp-tool": tool,
}: RouteOperation): Line {
  return [
    { kind: "text", text: "Operation " },
    { kind: "code", text: operationId },
    ...(tool === undefined
      ? []
      : [
          { kind: "text", text: ", MCP tool " } as const,
          {
            kind: "link",
            target: { kind: "page", path: "/docs/mcp", section: tool },
            children: [{ kind: "code", text: tool }],
          } as const,
        ]),
    { kind: "text", text: "." },
  ];
}

const WHOLE_NUMBER = /^\^\(\?:(?:0\|)?\[1-9\]\[0-9\]/;

function rangeOf(least: number | undefined, most: number | undefined): string {
  if (least !== undefined && most !== undefined)
    return ` from ${least} to ${most}`;
  if (least !== undefined) return ` from ${least}`;
  return most === undefined ? "" : ` up to ${most}`;
}

export function typeText(schema: ParameterSchema): string {
  const { type, format, pattern, minimum, maximum } = schema;
  if (schema.enum !== undefined) return `one of ${schema.enum.join(", ")}`;
  if (schema.items !== undefined) return `list: ${typeText(schema.items)}`;
  if (format === "uuid") return "UUID";
  if (format === "date-time") return "date and time";
  if (pattern !== undefined && WHOLE_NUMBER.test(pattern))
    return "whole number as a string";
  if (type === "boolean") return "true or false";
  if (type === "integer") return `integer${rangeOf(minimum, maximum)}`;
  const length = rangeOf(schema.minLength, schema.maxLength);
  return `${type ?? "any value"}${length === "" ? "" : ` with a length${length}`}`;
}

export function parameterRows({
  parameters = [],
}: RouteOperation): readonly ReadRow[] {
  return parameters
    .toSorted((a, b) => Number(b.required) - Number(a.required))
    .map(({ name, in: place, required, description, schema }) => ({
      term: [{ kind: "code", text: name }],
      detail: [
        {
          kind: "text",
          text: [
            place.charAt(0).toUpperCase() + place.slice(1),
            required ? "required" : "optional",
            typeText(schema),
          ].join(", "),
        },
      ],
      facts:
        description === undefined
          ? []
          : [[{ kind: "text", text: description }]],
    }));
}
