import { API_OPERATIONS } from "../components/docs/api-operation";
import type { PublicDocument } from "./public-document";

function resourceOf(path: string): string {
  const [first = "", second = ""] = path.split("/").filter(Boolean);
  return first === "v1" ? second : first;
}

export const API_RESOURCES: readonly string[] = [
  ...new Set(API_OPERATIONS.map(({ path }) => resourceOf(path))),
];

export function apiResourceDocument(resource: string): PublicDocument {
  const count = API_OPERATIONS.filter(
    ({ path }) => resourceOf(path) === resource,
  ).length;
  const routes = count === 1 ? "1 route" : `${count} routes`;
  const label = resource.replaceAll("-", " ");
  return {
    family: "reference",
    label,
    title: `API reference: ${label}`,
    metaTitle: `API reference: ${label} | Nech`,
    description: `Look up the Nech HTTP API for ${label}: ${routes} with the required access, the parameters and the schemas.`,
    lead: `${routes}. The [OpenAPI file](https://api.nech.ai/openapi.json) holds each response schema.`,
    blocks: [],
  };
}
