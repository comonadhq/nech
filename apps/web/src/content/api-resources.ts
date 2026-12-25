import {
  API_OPERATIONS,
  routeAccess,
  routeDescription,
  type ApiOperation,
} from "../components/docs/api-operation";
import { headingId } from "../lib/public-page/ids";
import { OPENAPI_FILE, schemaCode } from "../lib/public-page/reference";
import type { PublicDocument, ReferenceEntry } from "./public-document";

const LONGEST_RESPONSE_CHARACTERS = 12_000;

export function resourceOf(path: string): string {
  const [first = "", second = ""] = path.split("/").filter(Boolean);
  return first === "v1" ? second : first;
}

export const API_RESOURCES: readonly string[] = [
  ...new Set(API_OPERATIONS.map(({ path }) => resourceOf(path))),
];

const operationsOf = (resource: string) =>
  API_OPERATIONS.filter(({ path }) => resourceOf(path) === resource);

const nameOf = (resource: string) =>
  resource === "oauth" ? "OAuth" : resource.replaceAll("-", " ");

export function resourceLabel(resource: string): string {
  const name = nameOf(resource);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function countOf(count: number): string {
  return count === 1 ? "1 route" : `${count} routes`;
}

function entryOf({ method, path }: ApiOperation) {
  const name = `${method} ${path}`;
  return {
    id: headingId(name),
    name,
    method,
    access: routeAccess({ method, path }),
    summary: routeDescription({ method, path }),
  };
}

export function linkedEntries(resource: string): readonly ReferenceEntry[] {
  return operationsOf(resource).map((operation) => ({
    ...entryOf(operation),
    schema: { kind: "page", path: `/docs/api/${resource}` },
  }));
}

function shownSchema({ operation }: ApiOperation): ReferenceEntry["schema"] {
  const responses = Object.entries<object>(operation.responses);
  const leftToOpenApi = responses.flatMap(([status, response]) =>
    schemaCode(response).length > LONGEST_RESPONSE_CHARACTERS ? [status] : [],
  );
  const shown = responses.map(([status, response]) => [
    status,
    leftToOpenApi.includes(status)
      ? Object.fromEntries(
          Object.entries(response).filter(([key]) => key !== "content"),
        )
      : response,
  ]);
  return {
    kind: "operation",
    value: { ...operation, responses: Object.fromEntries(shown) },
    leftToOpenApi,
  };
}

export function apiResourceDocument(resource: string): PublicDocument {
  const operations = operationsOf(resource);
  const name = nameOf(resource);
  const routes = countOf(operations.length);
  return {
    family: "reference",
    label: resourceLabel(resource),
    title: `API reference: ${name}`,
    metaTitle: `API reference: ${name} | Nech`,
    description: `Look up the Nech HTTP API for ${name}: ${routes} with the required access, the parameters and the schemas.`,
    lead: `${routes}. Open a route to see its parameters, its body and its responses. The [OpenAPI file](${OPENAPI_FILE}) holds each schema in full.`,
    blocks: [
      {
        kind: "reference",
        markdown: "full",
        entries: operations.map((operation) => ({
          ...entryOf(operation),
          schema: shownSchema(operation),
        })),
      },
    ],
  };
}
