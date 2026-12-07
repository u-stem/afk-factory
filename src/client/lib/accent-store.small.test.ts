import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";

import * as reactDom from "react-dom";

import { ACCENT_STORAGE_KEY } from "@/client/lib/accent";
import { COLOR_SWITCHING_ATTRIBUTE } from "@/client/lib/color-switch";
import {
  type FakeRoot,
  installFakeDocument,
} from "@/client/lib/fake-document.test-support";

// `mock.module` は、同じ `bun test` の中で後に読み込まれるファイルにも残る。
// 終わったら、先に控えておいた本物の中身で差し替え直して、ほかのテストに漏らさない。
const actualReactDom = { ...reactDom };

let root: FakeRoot;
let restoreDocument: () => void;
// `flushSync` の中にいるか。と、呼ばれた時点で色の切り替えのガードが付いていたか。
let insideFlush = false;
let guardedAtFlush: boolean | undefined;

await mock.module("react-dom", () => ({
  ...actualReactDom,
  flushSync: (callback?: () => unknown) => {
    guardedAtFlush = root.attributes.has(COLOR_SWITCHING_ATTRIBUTE);
    insideFlush = true;
    try {
      callback?.();
    } finally {
      insideFlush = false;
    }
  },
}));

// モック越しに読ませるため、モックを据えてから読み込む。
const { createAccentStore } = await import("@/client/lib/accent-store");

const saved = new Map<string, string>();

function stubLocalStorage(setItem: (key: string, value: string) => void) {
  Object.defineProperty(globalThis, "localStorage", {
    value: { setItem },
    configurable: true,
  });
}

beforeEach(() => {
  ({ root, restore: restoreDocument } = installFakeDocument());
  insideFlush = false;
  guardedAtFlush = undefined;
  saved.clear();
  stubLocalStorage((key, value) => void saved.set(key, value));
});

afterEach(() => {
  restoreDocument();
  Reflect.deleteProperty(globalThis, "localStorage");
});

afterAll(async () => {
  await mock.module("react-dom", () => actualReactDom);
});

describe("createAccentStore", () => {
  test("starts with the given accent", () => {
    const store = createAccentStore("blue");

    expect(store.getSnapshot()).toBe("blue");
  });

  test("returns the chosen accent from the snapshot", () => {
    const store = createAccentStore("blue");

    store.setAccent("pink");

    expect(store.getSnapshot()).toBe("pink");
  });

  test("writes the accent attribute", () => {
    const store = createAccentStore("blue");

    store.setAccent("pink");

    expect(root.dataset["accent"]).toBe("pink");
  });

  test("saves the accent", () => {
    const store = createAccentStore("blue");

    store.setAccent("pink");

    expect(saved.get(ACCENT_STORAGE_KEY)).toBe("pink");
  });

  test("still notifies the listeners when saving fails", () => {
    stubLocalStorage(() => {
      throw new Error("quota exceeded");
    });
    const store = createAccentStore("blue");
    let notified = false;
    store.subscribe(() => {
      notified = true;
    });

    store.setAccent("pink");

    expect(notified).toBe(true);
  });

  test("stops notifying a listener that unsubscribed", () => {
    const store = createAccentStore("blue");
    let count = 0;
    const unsubscribe = store.subscribe(() => {
      count += 1;
    });
    unsubscribe();

    store.setAccent("pink");

    expect(count).toBe(0);
  });

  test("keeps transitions off while the listeners run", () => {
    const store = createAccentStore("blue");
    let guarded = false;
    store.subscribe(() => {
      guarded = root.attributes.has(COLOR_SWITCHING_ATTRIBUTE);
    });

    store.setAccent("pink");

    expect(guarded).toBe(true);
  });

  test("turns transitions back on afterwards", () => {
    const store = createAccentStore("blue");

    store.setAccent("pink");

    expect(root.attributes.has(COLOR_SWITCHING_ATTRIBUTE)).toBe(false);
  });

  test("writes the attribute before the listeners run", () => {
    const store = createAccentStore("blue");
    let seen: string | undefined;
    store.subscribe(() => {
      seen = root.dataset["accent"];
    });

    store.setAccent("pink");

    expect(seen).toBe("pink");
  });

  test("runs the listeners inside flushSync", () => {
    const store = createAccentStore("blue");
    let inside = false;
    store.subscribe(() => {
      inside = insideFlush;
    });

    store.setAccent("pink");

    expect(inside).toBe(true);
  });

  test("calls flushSync while transitions are off", () => {
    const store = createAccentStore("blue");

    store.setAccent("pink");

    expect(guardedAtFlush).toBe(true);
  });
});
