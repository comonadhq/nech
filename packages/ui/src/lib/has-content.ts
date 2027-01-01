import { Children, Fragment, isValidElement, type ReactNode } from "react";

export function hasContent(slot: ReactNode): boolean {
  return Children.toArray(slot).some((part) =>
    isValidElement<{ readonly children?: ReactNode }>(part) &&
    part.type === Fragment
      ? hasContent(part.props.children)
      : part !== "",
  );
}
