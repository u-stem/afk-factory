import { describe, expect, test } from "bun:test";

import {
  createDialogGroup,
  createDialogStore,
} from "@/client/lib/dialog-store";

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

describe("createDialogStore hand-off", () => {
  test("closes an open dialog when handing off", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);

    store.handOff();

    expect(store.isOpen()).toBe(false);
  });

  test("tells the close end to skip returning focus after a hand-off", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.handOff();

    const handedOff = store.takeHandOff();

    expect(handedOff).toBe(true);
  });

  test("forgets the focus target when handing off", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.handOff();

    const target = store.takeReturnTarget();

    expect(target).toBeNull();
  });

  test("reports a hand-off only once", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.handOff();
    store.takeHandOff();

    const again = store.takeHandOff();

    expect(again).toBe(false);
  });

  test("does nothing when handing off a closed dialog", () => {
    const store = createDialogStore<Target>();
    const count = countNotifications(store);

    store.handOff();

    expect([store.takeHandOff(), count()]).toEqual([false, 0]);
  });

  test("notifies subscribers when handing off", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    const count = countNotifications(store);

    store.handOff();

    expect(count()).toBe(1);
  });

  test("forgets the hand-off when the dialog opens again", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.handOff();
    store.setOpen(true, second);

    const handedOff = store.takeHandOff();

    expect(handedOff).toBe(false);
  });

  test("forgets the hand-off when the focus target is discarded", () => {
    const store = createDialogStore<Target>();
    store.setOpen(true, first);
    store.handOff();
    store.discardReturnTarget();

    const handedOff = store.takeHandOff();

    expect(handedOff).toBe(false);
  });
});

describe("createDialogGroup", () => {
  test("hands off another open dialog when one opens", () => {
    const group = createDialogGroup();
    const open = createDialogStore<Target>();
    const opening = createDialogStore<Target>();
    group.join(open);
    group.join(opening);
    open.setOpen(true, first);

    group.handOffOthers(opening);

    expect(open.takeHandOff()).toBe(true);
  });

  test("does not hand off the dialog that opens", () => {
    const group = createDialogGroup();
    const opening = createDialogStore<Target>();
    group.join(opening);
    opening.setOpen(true, first);

    group.handOffOthers(opening);

    expect(opening.isOpen()).toBe(true);
  });

  test("does not hand off a dialog that left the group", () => {
    const group = createDialogGroup();
    const left = createDialogStore<Target>();
    const opening = createDialogStore<Target>();
    const leave = group.join(left);
    group.join(opening);
    left.setOpen(true, first);
    leave();

    group.handOffOthers(opening);

    expect(left.isOpen()).toBe(true);
  });
});
