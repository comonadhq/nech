import {
  API_OPERATIONS,
  operationDescription,
  routeAccess,
} from "../../../components/docs/api-operation";
import { ReferenceDirectory } from "../../../components/docs/reference-directory";
import { REFERENCE } from "../../../lib/reference.generated";

export const metadata = {
  title: "API reference",
  description:
    "Look up Nech HTTP routes, required access, parameters, and response schemas for workspace agents and services.",
  alternates: { canonical: "/docs/api" },
};

const { paths: _paths, ...API_DOCUMENT } = REFERENCE.openapi;
const DOCUMENT_LABEL = "Document metadata and shared schemas";

const ENTRIES = [
  {
    label: DOCUMENT_LABEL,
    name: <span className="font-sans">{DOCUMENT_LABEL}</span>,
    access: "",
    detail: null,
    code: JSON.stringify(API_DOCUMENT, null, 2),
  },
  ...API_OPERATIONS.map(({ method, path, operation }) => {
    const description = operationDescription(operation);
    return {
      label: `${method} ${path}`,
      name: (
        <>
          <span className={`docs-method docs-method-${method.toLowerCase()}`}>
            {method}
          </span>{" "}
          <span className="min-w-0 wrap-anywhere">{path}</span>
        </>
      ),
      access: routeAccess({ method, path }),
      detail: description === "" ? null : <p>{description}</p>,
      code: JSON.stringify(operation, null, 2),
    };
  }),
];

export default function ApiReference() {
  const { info, openapi } = API_DOCUMENT;
  return (
    <>
      <h1>API reference</h1>
      <p className="docs-lead mb-10">
        {info.title} {info.version}, OpenAPI {openapi}
      </p>
      <div className="docs-directory">
        <ReferenceDirectory entries={ENTRIES} />
      </div>
    </>
  );
}
