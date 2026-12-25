import type { Page } from "@playwright/test";

export const countDrawn = (page: Page, selector: string) =>
  page.addInitScript((wanted) => {
    const drawn = new Set<Element>();
    Reflect.set(window, "drawnElements", drawn);
    new MutationObserver(() => {
      for (const element of document.querySelectorAll(wanted))
        drawn.add(element);
    }).observe(document, { childList: true, subtree: true });
  }, selector);

export const drawnOn = (page: Page) =>
  page.evaluate(() => {
    const drawn: unknown = Reflect.get(window, "drawnElements");
    const elements = drawn instanceof Set ? [...drawn] : [];
    return {
      drawn: elements.length,
      gone: elements.filter(
        (element) => !(element instanceof Element) || !element.isConnected,
      ).length,
    };
  });
