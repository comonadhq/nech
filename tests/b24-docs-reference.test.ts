import { expect, test } from "bun:test";
import { createAppRouter, listProjectedDoors } from "../apps/api/src/router";
import { REFERENCE } from "../apps/web/src/lib/reference.generated";
import { renderDocsReference } from "../tooling/generate-docs-reference";

test("[control:b24-web-reference] the published reference matches every projected door and the current registries", async () => {
  const published = Bun.file(
    new URL("../apps/web/src/lib/reference.generated.ts", import.meta.url),
  );
  expect(await published.text()).toBe(renderDocsReference());
  expect(REFERENCE.openapi.openapi).toBe("3.1.0");
  expect(REFERENCE.mcpTools).toHaveLength(111);
  expect(REFERENCE.cliOperations).toHaveLength(115);
  expect(
    REFERENCE.openapi.paths["/v1/exports/{exportId}"].get.parameters,
  ).toContainEqual({
    name: "exportId",
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
  });
  const doors = listProjectedDoors(createAppRouter());
  expect(doors).toHaveLength(199);
  const paths = new Map(
    Object.entries(REFERENCE.openapi.paths).map(([path, item]) => [
      path,
      new Map(Object.entries(item)),
    ]),
  );
  for (const { procedurePath, meta } of doors) {
    expect(
      paths.get(meta.rest.path)?.get(meta.rest.method.toLowerCase()),
    ).toMatchObject({ operationId: procedurePath });
  }
});
