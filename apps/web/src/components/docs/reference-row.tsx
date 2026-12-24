import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { ReferenceEntry } from "../../content/public-document";
import type { RoutePart } from "../../lib/public-page/reference";

export type ReferenceItem = Omit<ReferenceEntry, "schema"> & {
  readonly intro: ReactNode;
  readonly parts: readonly RoutePart[];
};

export const REFERENCE_ITEM_CLASS = "border-b border-edge pb-3.5";

export const REFERENCE_ROW_CLASS =
  "group grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-none pt-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]";

export const REFERENCE_LINK_CLASS =
  "grid gap-x-4 gap-y-1 pt-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center";

const BEFORE_SLASH = /(?=\/)/;

function BrokenAtSlash({ path }: { readonly path: string }) {
  return path.split(BEFORE_SLASH).map((part, index) => (
    <Fragment key={index}>
      {index === 0 ? null : <wbr />}
      {part}
    </Fragment>
  ));
}

export function ReferenceName({
  name,
  method,
}: Pick<ReferenceEntry, "name" | "method">) {
  const path = method === undefined ? name : name.slice(method.length + 1);
  return (
    <span className="flex min-w-0 items-baseline gap-3 font-mono text-sm sm:text-[0.9375rem]">
      {method === undefined ? null : (
        <>
          <span className={`docs-method docs-method-${method.toLowerCase()}`}>
            {method}
          </span>{" "}
        </>
      )}
      <span className="min-w-0 wrap-anywhere">
        <BrokenAtSlash path={path} />
      </span>
    </span>
  );
}

export function ReferenceAccess({ access }: Pick<ReferenceEntry, "access">) {
  return (
    <span className="col-start-1 font-mono text-[0.8125rem] font-normal text-ink-muted sm:col-start-auto">
      {access}
    </span>
  );
}

export function RowArrow({ className = "" }: { readonly className?: string }) {
  return (
    <ChevronDown
      aria-hidden="true"
      className={`size-4 flex-none text-ink-muted transition-transform group-aria-expanded:rotate-180 forced-colors:text-inherit ${className}`}
    />
  );
}

export function ReferenceRow({
  access,
  ...name
}: Pick<ReferenceEntry, "name" | "method" | "access">) {
  return (
    <>
      <ReferenceName {...name} /> <ReferenceAccess access={access} />
      <RowArrow className="col-start-2 row-start-1 sm:col-start-3" />
    </>
  );
}

export function ReferenceSummary({
  route,
  summary,
}: Pick<ReferenceEntry, "route" | "summary">) {
  return (
    <>
      {route === undefined ? null : (
        <p className="mt-1 mb-0 font-mono text-[0.8125rem] text-ink-muted wrap-anywhere">
          <BrokenAtSlash path={route} />
        </p>
      )}
      {summary === "" ? null : (
        <p className="mt-1 mb-0 max-w-144 text-base text-ink-muted">
          {summary}
        </p>
      )}
    </>
  );
}
