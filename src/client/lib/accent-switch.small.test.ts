import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { switchAccent } from "@/client/lib/accent-switch";
import { COLOR_SWITCHING_ATTRIBUTE } from "@/client/lib/color-switch";

type FakeRoot = {
  dataset: Record<string, string>;
  attributes: Set<string>;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  getBoundingClientRect: () => void;
};

function createRoot(): FakeRoot {
  const attributes = new Set<string>();
  return {
    dataset: {},
    attributes,
    setAttribute: (name) => void attributes.add(name),
    removeAttribute: (name) => void attributes.delete(name),
    getBoundingClientRect: () => undefined,
  };
}

const originalDocument = Object.getOwnPropertyDescriptor(
  globalThis,
  "document",
);

let root: FakeRoot;

beforeEach(() => {
  root = createRoot();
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

describe("switchAccent", () => {
  test("sets the accent attribute", () => {
    switchAccent("pink", () => undefined);

    expect(root.dataset["accent"]).toBe("pink");
  });

  test("keeps transitions off while the screens are notified", () => {
    let guarded = false;

    switchAccent("pink", () => {
      guarded = root.attributes.has(COLOR_SWITCHING_ATTRIBUTE);
    });

    expect(guarded).toBe(true);
  });

  test("writes the accent before the screens are notified", () => {
    let seen: string | undefined;

    switchAccent("pink", () => {
      seen = root.dataset["accent"];
    });

    expect(seen).toBe("pink");
  });

  test("turns transitions back on afterwards", () => {
    switchAccent("pink", () => undefined);

    expect(root.attributes.has(COLOR_SWITCHING_ATTRIBUTE)).toBe(false);
  });
});
