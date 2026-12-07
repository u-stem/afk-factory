import { afterEach, describe, expect, test } from "bun:test";

import {
  createNotificationsStore,
  HANDLED_STORAGE_KEY,
  NOTIFICATIONS_STORAGE_KEY,
  parseHandledKeys,
  readHandledKeys,
  saveHandledKeys,
} from "@/client/lib/notification-storage";

const saved = new Map<string, string>();

function stubLocalStorage(storage: Pick<Storage, "getItem" | "setItem">) {
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

function stubWorkingStorage() {
  saved.clear();
  stubLocalStorage({
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  });
}

function stubBrokenStorage() {
  stubLocalStorage({
    getItem: () => {
      throw new Error("access denied");
    },
    setItem: () => {
      throw new Error("quota exceeded");
    },
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("createNotificationsStore", () => {
  test("starts off when nothing is saved", () => {
    stubWorkingStorage();

    expect(createNotificationsStore().getSnapshot()).toBe(false);
  });

  test("starts on when on was saved", () => {
    stubWorkingStorage();
    saved.set(NOTIFICATIONS_STORAGE_KEY, "on");

    expect(createNotificationsStore().getSnapshot()).toBe(true);
  });

  test("starts off when the saved value is not on", () => {
    stubWorkingStorage();
    saved.set(NOTIFICATIONS_STORAGE_KEY, "yes");

    expect(createNotificationsStore().getSnapshot()).toBe(false);
  });

  test("starts off when the storage cannot be read", () => {
    stubBrokenStorage();

    expect(createNotificationsStore().getSnapshot()).toBe(false);
  });

  test("returns the chosen value from the snapshot", () => {
    stubWorkingStorage();
    const store = createNotificationsStore();

    store.set(true);

    expect(store.getSnapshot()).toBe(true);
  });

  test("saves on as on", () => {
    stubWorkingStorage();

    createNotificationsStore().set(true);

    expect(saved.get(NOTIFICATIONS_STORAGE_KEY)).toBe("on");
  });

  test("saves off as off", () => {
    stubWorkingStorage();

    createNotificationsStore().set(false);

    expect(saved.get(NOTIFICATIONS_STORAGE_KEY)).toBe("off");
  });

  test("still notifies the listeners when saving fails", () => {
    stubBrokenStorage();
    const store = createNotificationsStore();
    let notified = false;
    store.subscribe(() => {
      notified = true;
    });

    store.set(true);

    expect(notified).toBe(true);
  });

  test("does not notify the listeners when the value does not change", () => {
    stubWorkingStorage();
    const store = createNotificationsStore();
    let count = 0;
    store.subscribe(() => {
      count += 1;
    });

    store.set(false);

    expect(count).toBe(0);
  });

  test("stops notifying a listener that unsubscribed", () => {
    stubWorkingStorage();
    const store = createNotificationsStore();
    let count = 0;
    const unsubscribe = store.subscribe(() => {
      count += 1;
    });
    unsubscribe();

    store.set(true);

    expect(count).toBe(0);
  });

  test("follows the saved value when it is read again", () => {
    stubWorkingStorage();
    const store = createNotificationsStore();
    saved.set(NOTIFICATIONS_STORAGE_KEY, "on");

    store.reload();

    expect(store.getSnapshot()).toBe(true);
  });

  test("notifies the listeners when the value read again differs", () => {
    stubWorkingStorage();
    const store = createNotificationsStore();
    let notified = false;
    store.subscribe(() => {
      notified = true;
    });
    saved.set(NOTIFICATIONS_STORAGE_KEY, "on");

    store.reload();

    expect(notified).toBe(true);
  });

  test("does not notify the listeners when the value read again is the same", () => {
    stubWorkingStorage();
    const store = createNotificationsStore();
    let count = 0;
    store.subscribe(() => {
      count += 1;
    });

    store.reload();

    expect(count).toBe(0);
  });
});

describe("parseHandledKeys", () => {
  test.each([
    ["nothing saved", null],
    ["broken JSON", "[a"],
    ["not an array", '{"a":1}'],
    ["an array of numbers", "[1,2]"],
  ])("returns no key (%s)", (_case, raw) => {
    expect(parseHandledKeys(raw)).toEqual([]);
  });

  test("returns the saved keys", () => {
    expect(parseHandledKeys('["idle:gh_missing","paused:run-1"]')).toEqual([
      "idle:gh_missing",
      "paused:run-1",
    ]);
  });
});

describe("the handled keys", () => {
  test("reads back the saved keys", () => {
    stubWorkingStorage();

    saveHandledKeys(["a", "b"]);

    expect(readHandledKeys()).toEqual(["a", "b"]);
  });

  test("saves under the handled key", () => {
    stubWorkingStorage();

    saveHandledKeys(["a"]);

    expect(saved.get(HANDLED_STORAGE_KEY)).toBe('["a"]');
  });

  test("reads no key when the storage cannot be read", () => {
    stubBrokenStorage();

    expect(readHandledKeys()).toEqual([]);
  });

  test("does not throw when the keys cannot be saved", () => {
    stubBrokenStorage();

    expect(() => saveHandledKeys(["a"])).not.toThrow();
  });
});
