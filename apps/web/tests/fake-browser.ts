import { Button } from "@nech/ui";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

interface Span {
  readonly left: number;
  readonly right: number;
}

export interface FakeRow {
  scrollLeft: number;
  readonly getBoundingClientRect: () => Span;
}

interface FakeItem {
  readonly closest: (selector: string) => FakeRow | null;
  readonly getBoundingClientRect: () => Span;
}

interface ElementProps {
  readonly children?: ReactNode;
  readonly onClick?: () => void;
  readonly ref?: (item: FakeItem) => void;
}

interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly motion: "no-preference" | "reduce";
}

const replacedGlobals = new Map<string, PropertyDescriptor | undefined>();

export function setFakeGlobals(
  values: Readonly<Record<string, unknown>>,
): void {
  for (const [name, value] of Object.entries(values)) {
    if (!replacedGlobals.has(name))
      replacedGlobals.set(
        name,
        Object.getOwnPropertyDescriptor(globalThis, name),
      );
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
}

export function removeFakeGlobals(): void {
  for (const [name, descriptor] of replacedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  replacedGlobals.clear();
}

export function fakeElement(): HTMLElement {
  class FakeElement extends EventTarget {
    readonly dataset = {};
    readonly style = { setProperty: () => {}, removeProperty: () => {} };
    readonly getBoundingClientRect = () => ({ top: 0, height: 2560 });
  }
  setFakeGlobals({ HTMLElement: FakeElement });
  const element: unknown = new FakeElement();
  if (!(element instanceof HTMLElement)) throw new Error("no fake element");
  return element;
}

export function mediaMatches(query: string, viewport: Viewport): boolean {
  return query.split(" and ").every((condition) => {
    const [, feature, value = ""] = /^\((.+): (.+)\)$/.exec(condition) ?? [];
    switch (feature) {
      case "min-width":
        return viewport.width >= Number.parseInt(value, 10);
      case "min-height":
        return viewport.height >= Number.parseInt(value, 10);
      case "prefers-reduced-motion":
        return viewport.motion === value;
      default:
        throw new Error(`The test cannot read the condition "${condition}".`);
    }
  });
}

export function elementsIn(
  node: ReactNode,
): readonly ReactElement<ElementProps>[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<ElementProps>(child)) return [];
    if (typeof child.type === "function" && child.type !== Button)
      return elementsIn(Reflect.apply(child.type, undefined, [child.props]));
    return [child, ...elementsIn(child.props.children)];
  });
}
