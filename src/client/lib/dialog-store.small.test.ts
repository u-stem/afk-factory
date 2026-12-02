import { describe, expect, test } from "bun:test";

import { createDialogStore } from "@/client/lib/dialog-store";

// 戻す先の要素の代わり。ストアは中身を見ずに覚えて返すだけなので、名前で見分ける。
type Target = { readonly name: string };

const first: Target = { name: "first" };
const second: Target = { name: "second" };

// 変化を知らされた回数を数える。
function countNotifications(store: {
  subscribe: (listener: () => void) => () => void;
}): () => number {
  let count = 0;
  store.subscribe(() => {
    count += 1;
  });
  return () => count;
}

describe("createDialogStore", () => {
  test("starts closed", () => {
    const store = createDialogStore<Target>();

    expect(store.isOpen()).toBe(false);
  });

  test("opens when asked to open", () => {
    const store = createDialogStore<Target>();

    store.setOpen(true, first);

    expect(store.isOpen()).toBe(true);
  });

  test("closes when asked to close", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);

    store.setOpen(false, null);

    expect(store.isOpen()).toBe(false);
  });

  test.each([
    ["opening", false, true],
    ["closing", true, false],
  ])("notifies subscribers of a change (%s)", (_case, from, to) => {
    const store = createDialogStore<Target>();
    store.setOpen(from, first);
    const notifications = countNotifications(store);

    store.setOpen(to, second);

    expect(notifications()).toBe(1);
  });

  test.each([
    ["opening", false, true],
    ["closing", true, false],
  ])(
    "lets subscribers read the new state when notified (%s)",
    (_case, from, to) => {
      const store = createDialogStore<Target>();
      store.setOpen(from, first);
      const seen: boolean[] = [];
      store.subscribe(() => {
        seen.push(store.isOpen());
      });

      store.setOpen(to, second);

      expect(seen).toEqual([to]);
    },
  );

  test("lets subscribers read the incremented count when notified of a request to open while open", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    const seen: number[] = [];
    store.subscribe(() => {
      seen.push(store.focusRequests());
    });

    store.setOpen(true, second);

    expect(seen).toEqual([1]);
  });

  test("does not notify when asked to close while closed", () => {
    const store = createDialogStore<Target>();
    const notifications = countNotifications(store);

    store.setOpen(false, null);

    expect(notifications()).toBe(0);
  });

  test("stops notifying after unsubscribing", () => {
    const store = createDialogStore<Target>();
    let count = 0;
    const unsubscribe = store.subscribe(() => {
      count += 1;
    });
    unsubscribe();

    store.setOpen(true, first);

    expect(count).toBe(0);
  });

  test("does not count opening a closed dialog as a request", () => {
    const store = createDialogStore<Target>();

    store.setOpen(true, first);

    expect(store.focusRequests()).toBe(0);
  });

  test("counts a request to open while open", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);

    store.setOpen(true, second);

    expect(store.focusRequests()).toBe(1);
  });

  test("notifies subscribers of a request to open while open", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    const notifications = countNotifications(store);

    store.setOpen(true, second);

    expect(notifications()).toBe(1);
  });

  test("returns the element focused before opening", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);

    expect(store.takeReturnTarget()).toBe(first);
  });

  test("keeps the first element when reopened during the close", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.setOpen(false, second);

    store.setOpen(true, second);

    expect(store.takeReturnTarget()).toBe(first);
  });

  test("does not take an element from a request to open while open", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, null);

    store.setOpen(true, second);

    expect(store.takeReturnTarget()).toBeNull();
  });

  test("forgets the element once taken", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.takeReturnTarget();

    expect(store.takeReturnTarget()).toBeNull();
  });

  test("forgets the element when discarded", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);

    store.discardReturnTarget();

    expect(store.takeReturnTarget()).toBeNull();
  });

  test("remembers a new element after the old one was discarded", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.setOpen(false, first);
    store.discardReturnTarget();

    store.setOpen(true, second);

    expect(store.takeReturnTarget()).toBe(second);
  });
});
