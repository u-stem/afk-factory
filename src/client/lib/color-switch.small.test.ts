import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  COLOR_SWITCHING_ATTRIBUTE,
  withoutTransitions,
} from "@/client/lib/color-switch";

const attributes = new Set<string>();
let guardedAtLayout: boolean | undefined;

const root = {
  setAttribute: (name: string) => void attributes.add(name),
  removeAttribute: (name: string) => void attributes.delete(name),
  getBoundingClientRect: () => {
    guardedAtLayout = attributes.has(COLOR_SWITCHING_ATTRIBUTE);
  },
};

const originalDocument = Object.getOwnPropertyDescriptor(
  globalThis,
  "document",
);

beforeEach(() => {
  attributes.clear();
  guardedAtLayout = undefined;
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: root },
    configurable: true,
  });
});

afterEach(() => {
  if (originalDocument === undefined) {
    Reflect.deleteProperty(globalThis, "document");
  } else {
    Object.defineProperty(globalThis, "document", originalDocument);
  }
});

describe("withoutTransitions", () => {
  test("sets the attribute while the update runs", () => {
    let guarded = false;

    withoutTransitions(() => {
      guarded = attributes.has(COLOR_SWITCHING_ATTRIBUTE);
    });

    expect(guarded).toBe(true);
  });

  test("forces layout before the attribute is removed", () => {
    withoutTransitions(() => undefined);

    expect(guardedAtLayout).toBe(true);
  });

  test("removes the attribute afterwards", () => {
    withoutTransitions(() => undefined);

    expect(attributes.has(COLOR_SWITCHING_ATTRIBUTE)).toBe(false);
  });

  test("removes the attribute when the update throws", () => {
    try {
      withoutTransitions(() => {
        throw new Error("update failed");
      });
    } catch {
      // 例外を握りつぶすのではなく、属性が外れたかだけを確かめる。
    }

    expect(attributes.has(COLOR_SWITCHING_ATTRIBUTE)).toBe(false);
  });
});
