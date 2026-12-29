import { describe, expect, test } from "bun:test";

import {
  afterIdOf,
  EMPTY_SAVE_QUEUE,
  hasDragMoved,
  moveByStep,
  movedAnnouncement,
  movedBeyondDragThreshold,
  reorderableIds,
  reorderFailureMessage,
  reorderHint,
  reorderStep,
  type SaveQueue,
  startsReorderDrag,
  stepSaveQueue,
  weaveVisibleOrder,
} from "@/client/features/work-items/lib/reorder";
import type { WorkListItem } from "@/shared/work-rows";

const ANY = () => true;
const NOW = Date.parse("2026-12-22T00:00:00.000Z");
const LATER = "2026-12-24T08:00:00.000Z";

const MOVE_A = { id: "a", afterId: null };
const MOVE_B = { id: "b", afterId: "a" };
const MOVE_C = { id: "c", afterId: "b" };

const NO_MODIFIERS = {
  altKey: false,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
};

describe("stepSaveQueue", () => {
  test("sends a move added to an idle queue", () => {
    const step = stepSaveQueue(EMPTY_SAVE_QUEUE, { type: "add", move: MOVE_A });

    expect(step).toEqual({
      queue: { sending: MOVE_A, waiting: [] },
      send: MOVE_A,
      reload: false,
    });
  });

  test("keeps a move added while sending another waiting", () => {
    const queue: SaveQueue = { sending: MOVE_A, waiting: [MOVE_B] };

    const step = stepSaveQueue(queue, { type: "add", move: MOVE_C });

    expect(step).toEqual({
      queue: { sending: MOVE_A, waiting: [MOVE_B, MOVE_C] },
      send: undefined,
      reload: false,
    });
  });

  test("sends the next move after one is saved", () => {
    const queue: SaveQueue = { sending: MOVE_A, waiting: [MOVE_B, MOVE_C] };

    const step = stepSaveQueue(queue, { type: "saved" });

    expect(step).toEqual({
      queue: { sending: MOVE_B, waiting: [MOVE_C] },
      send: MOVE_B,
      reload: false,
    });
  });

  test("reloads once after the last move is saved", () => {
    const queue: SaveQueue = { sending: MOVE_A, waiting: [] };

    const step = stepSaveQueue(queue, { type: "saved" });

    expect(step).toEqual({
      queue: EMPTY_SAVE_QUEUE,
      send: undefined,
      reload: true,
    });
  });

  test("drops the waiting moves and reloads after a failure", () => {
    const queue: SaveQueue = { sending: MOVE_A, waiting: [MOVE_B, MOVE_C] };

    const step = stepSaveQueue(queue, { type: "failed" });

    expect(step).toEqual({
      queue: EMPTY_SAVE_QUEUE,
      send: undefined,
      reload: true,
    });
  });
});

describe("afterIdOf", () => {
  test.each([
    ["the item before it", "c", "b"],
    ["null for the first item", "a", null],
    ["null for an item that is not in the order", "x", null],
  ])("returns %s", (_name, id, expected) => {
    expect(afterIdOf(["a", "b", "c"], id)).toBe(expected);
  });
});

describe("weaveVisibleOrder", () => {
  // 全体の順は a x b y c で、見えているのは a b c。
  const ORDER = ["a", "x", "b", "y", "c"];

  test.each([
    [
      "right after the visible item above it",
      ["b", "a", "c"],
      "a",
      ["x", "b", "a", "y", "c"],
    ],
    [
      "right before the next visible item when moved to the top",
      ["c", "a", "b"],
      "c",
      ["c", "a", "x", "b", "y"],
    ],
    [
      "right after the visible item above it when moved to the bottom",
      ["a", "c", "b"],
      "b",
      ["a", "x", "y", "c", "b"],
    ],
  ])("places the moved item %s", (_case, visible, id, expected) => {
    expect(weaveVisibleOrder(ORDER, visible, id, ANY)).toEqual(expected);
  });

  test("goes before the hidden parts of work in progress when moved to the top", () => {
    expect(weaveVisibleOrder(["r", "a", "b"], ["b", "a"], "b", ANY)).toEqual([
      "b",
      "r",
      "a",
    ]);
  });

  test("goes before every item of the product, and keeps the other products in place, when moved to the top of a product", () => {
    const inProduct = (id: string) => id !== "x";

    expect(
      weaveVisibleOrder(["x", "r", "a", "b"], ["b", "a"], "b", inProduct),
    ).toEqual(["x", "b", "r", "a"]);
  });

  test("matches the visible order when every item is visible", () => {
    expect(
      weaveVisibleOrder(["a", "b", "c"], ["b", "a", "c"], "b", ANY),
    ).toEqual(["b", "a", "c"]);
  });

  test("skips a visible item above it that is missing from the order", () => {
    expect(weaveVisibleOrder(ORDER, ["z", "c", "a", "b"], "c", ANY)).toEqual([
      "c",
      "a",
      "x",
      "b",
      "y",
    ]);
  });

  test.each([
    ["the moved item is not visible", ["a", "b", "c"], "x"],
    ["the moved item is not in the order", ["a", "z", "b", "c"], "z"],
    ["no other item is visible", ["a"], "a"],
    ["the visible neighbors are missing from the order", ["z", "a", "w"], "a"],
  ])("keeps the order when %s", (_case, visible, id) => {
    expect(weaveVisibleOrder(ORDER, visible, id, ANY)).toEqual(ORDER);
  });
});

describe("weaveVisibleOrder across rows that are not todo", () => {
  // 全体の順は a r b f c で、r は進行中、f は失敗。動かせるのは a b c。
  const ORDER = ["a", "r", "b", "f", "c"];

  test.each([
    [
      "down past a running item",
      ["b", "a", "c"],
      "a",
      ["r", "b", "a", "f", "c"],
    ],
    ["up past a failed item", ["a", "c", "b"], "c", ["a", "c", "r", "b", "f"]],
    ["to the top", ["c", "a", "b"], "c", ["c", "a", "r", "b", "f"]],
    ["to the bottom", ["b", "c", "a"], "a", ["r", "b", "f", "c", "a"]],
  ])(
    "keeps the other rows in place when moving %s",
    (_case, visible, id, expected) => {
      expect(weaveVisibleOrder(ORDER, visible, id, ANY)).toEqual(expected);
    },
  );
});

describe("reorderableIds", () => {
  const item = (
    id: string,
    overrides: Partial<WorkListItem> = {},
  ): readonly [string, WorkListItem] => [
    id,
    {
      id,
      number: 1,
      title: id,
      productId: null,
      kind: "feature",
      status: "todo",
      run: null,
      turn: null,
      parent: null,
      origin: null,
      ...overrides,
    },
  ];
  const parent = {
    id: "parent",
    number: 1,
    title: "parent",
    status: "awaiting_children",
  } as const;
  const ITEMS = new Map([
    item("a", { productId: "p-1" }),
    item("running", { status: "running" }),
    item("parent", { status: "awaiting_children" }),
    item("part", { parent }),
    item("later", { startAfter: LATER }),
    item("b"),
  ]);
  const ORDER = [...ITEMS.keys()];
  const EVERYTHING = { productId: undefined, matches: undefined };

  test("keeps only the work that has not begun and waits for its turn", () => {
    expect(reorderableIds(ORDER, ITEMS, EVERYTHING, NOW)).toEqual(["a", "b"]);
  });

  test("keeps only the work of the product", () => {
    expect(
      reorderableIds(ORDER, ITEMS, { ...EVERYTHING, productId: "p-1" }, NOW),
    ).toEqual(["a"]);
  });

  test("keeps only the work that the filter matches", () => {
    expect(
      reorderableIds(
        ORDER,
        ITEMS,
        { ...EVERYTHING, matches: new Set(["b"]) },
        NOW,
      ),
    ).toEqual(["b"]);
  });

  test("puts an item back in its place when its start time comes", () => {
    expect(reorderableIds(ORDER, ITEMS, EVERYTHING, Date.parse(LATER))).toEqual(
      ["a", "later", "b"],
    );
  });

  test("follows the order on the screen, and skips the items that are gone", () => {
    expect(reorderableIds(["b", "gone", "a"], ITEMS, EVERYTHING, NOW)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("moveByStep", () => {
  test.each([
    ["up", "b", -1, ["b", "a", "c"]],
    ["down", "b", 1, ["a", "c", "b"]],
  ] as const)("moves an item one step %s", (_name, id, step, expected) => {
    expect(moveByStep(["a", "b", "c"], id, step)).toEqual([...expected]);
  });

  test.each([
    ["up from the top", "a", -1],
    ["down from the bottom", "c", 1],
    ["an item not in the list", "z", 1],
  ] as const)("returns undefined for moving %s", (_name, id, step) => {
    expect(moveByStep(["a", "b", "c"], id, step)).toBeUndefined();
  });
});

describe("hasDragMoved", () => {
  test.each([
    ["the same order", ["a", "b", "c"], false],
    ["a different order", ["b", "a", "c"], true],
    ["an item removed elsewhere", ["a", "c"], false],
    ["an item added elsewhere", ["a", "b", "x", "c"], false],
    ["a different order with an item removed", ["c", "a"], true],
  ])("returns the change for %s", (_name, after, expected) => {
    expect(hasDragMoved("a", ["a", "b", "c"], after)).toBe(expected);
  });

  test("returns false when the dragged item is gone", () => {
    expect(hasDragMoved("b", ["a", "b", "c"], ["c", "a"])).toBe(false);
  });

  test("returns false when the dragged item was not in the start order", () => {
    expect(hasDragMoved("x", ["a", "b"], ["x", "b", "a"])).toBe(false);
  });
});

describe("reorderStep", () => {
  test.each([
    ["ArrowUp", -1],
    ["ArrowDown", 1],
  ] as const)("returns the step for Alt + %s", (key, expected) => {
    expect(reorderStep({ ...NO_MODIFIERS, key, altKey: true })).toBe(expected);
  });

  test.each([
    ["an arrow without Alt", { ...NO_MODIFIERS, key: "ArrowUp" }],
    [
      "another key with Alt",
      { ...NO_MODIFIERS, key: "ArrowLeft", altKey: true },
    ],
    [
      "Alt and Shift",
      { ...NO_MODIFIERS, key: "ArrowUp", altKey: true, shiftKey: true },
    ],
    [
      "Alt and Meta",
      { ...NO_MODIFIERS, key: "ArrowUp", altKey: true, metaKey: true },
    ],
    [
      "Alt and Control",
      { ...NO_MODIFIERS, key: "ArrowUp", altKey: true, ctrlKey: true },
    ],
  ])("ignores %s", (_name, event) => {
    expect(reorderStep(event)).toBeUndefined();
  });
});

describe("startsReorderDrag", () => {
  test("starts with the main mouse button", () => {
    expect(
      startsReorderDrag({ ...NO_MODIFIERS, pointerType: "mouse", button: 0 }),
    ).toBe(true);
  });

  test.each([
    ["touch", { ...NO_MODIFIERS, pointerType: "touch", button: 0 }],
    ["pen", { ...NO_MODIFIERS, pointerType: "pen", button: 0 }],
    ["another button", { ...NO_MODIFIERS, pointerType: "mouse", button: 1 }],
    [
      "Meta",
      { ...NO_MODIFIERS, pointerType: "mouse", button: 0, metaKey: true },
    ],
    [
      "Control",
      { ...NO_MODIFIERS, pointerType: "mouse", button: 0, ctrlKey: true },
    ],
    [
      "Shift",
      { ...NO_MODIFIERS, pointerType: "mouse", button: 0, shiftKey: true },
    ],
    ["Alt", { ...NO_MODIFIERS, pointerType: "mouse", button: 0, altKey: true }],
  ])("does not start with %s", (_name, event) => {
    expect(startsReorderDrag(event)).toBe(false);
  });
});

describe("reorderHint", () => {
  test.each([
    [true, "⌥ と上下の矢印で並び順を変えられます。"],
    [false, "Alt と上下の矢印で並び順を変えられます。"],
  ])("names the modifier key (apple: %p)", (apple, expected) => {
    expect(reorderHint(apple)).toBe(expected);
  });
});

describe("movedAnnouncement", () => {
  test("tells the new place in the queue", () => {
    expect(movedAnnouncement(3)).toBe("着手待ちの3番目に動かしました。");
  });
});

describe("reorderFailureMessage", () => {
  test.each([
    ["conflict", "一覧が変わっていたため並べ替えを保存できませんでした。"],
    ["network", "並べ替えを保存できませんでした。もう一度試してください。"],
    ["server", "並べ替えを保存できませんでした。もう一度試してください。"],
  ] as const)("returns the message for %s", (reason, expected) => {
    expect(reorderFailureMessage(reason)).toBe(expected);
  });
});

describe("movedBeyondDragThreshold", () => {
  test.each([
    ["not at all", { x: 10, y: 10 }, false],
    ["2 px", { x: 12, y: 10 }, false],
    ["a diagonal under 3 px", { x: 12, y: 12 }, false],
    ["3 px", { x: 13, y: 10 }, true],
    ["3 px upward", { x: 10, y: 7 }, true],
    ["a diagonal of 3 px or more", { x: 13, y: 13 }, true],
  ])("returns the result for a move of %s", (_name, to, expected) => {
    expect(movedBeyondDragThreshold({ x: 10, y: 10 }, to)).toBe(expected);
  });
});
