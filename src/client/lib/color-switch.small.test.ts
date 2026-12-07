import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  COLOR_SWITCHING_ATTRIBUTE,
  withoutTransitions,
} from "@/client/lib/color-switch";
import {
  type FakeRoot,
  installFakeDocument,
} from "@/client/lib/fake-document.test-support";

let root: FakeRoot;
let restoreDocument: () => void;

beforeEach(() => {
  ({ root, restore: restoreDocument } = installFakeDocument());
});

afterEach(() => {
  restoreDocument();
});

describe("withoutTransitions", () => {
  test("sets the attribute while the update runs", () => {
    let guarded = false;

    withoutTransitions(() => {
      guarded = root.attributes.has(COLOR_SWITCHING_ATTRIBUTE);
    });

    expect(guarded).toBe(true);
  });

  test("forces layout before the attribute is removed", () => {
    withoutTransitions(() => undefined);

    expect(root.guardedAtLayout).toEqual([true]);
  });

  test("removes the attribute afterwards", () => {
    withoutTransitions(() => undefined);

    expect(root.attributes.has(COLOR_SWITCHING_ATTRIBUTE)).toBe(false);
  });

  test("removes the attribute when the update throws", () => {
    try {
      withoutTransitions(() => {
        throw new Error("update failed");
      });
    } catch {
      // 例外を握りつぶすのではなく、属性が外れたかだけを確かめる。
    }

    expect(root.attributes.has(COLOR_SWITCHING_ATTRIBUTE)).toBe(false);
  });
});
