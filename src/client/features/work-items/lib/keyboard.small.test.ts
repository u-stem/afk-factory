import { describe, expect, test } from "bun:test";
import {
  isComposing,
  isPlainEnter,
  isPreviewShortcut,
  isSaveShortcut,
  type KeyEvent,
} from "@/client/features/work-items/lib/keyboard";

const IME_KEY_CODE = 229;

function key(key: string, overrides: Partial<KeyEvent> = {}): KeyEvent {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 0,
    ...overrides,
  };
}

describe("isComposing", () => {
  test.each([
    ["composing", key("Enter", { isComposing: true })],
    ["Safari right after the commit", key("Enter", { keyCode: IME_KEY_CODE })],
  ])("detects input method composition (%s)", (_case, event) => {
    expect(isComposing(event)).toBe(true);
  });

  test("passes ordinary keys", () => {
    expect(isComposing(key("Enter", { keyCode: 13 }))).toBe(false);
  });
});

describe("isPlainEnter", () => {
  test("accepts Enter alone", () => {
    expect(isPlainEnter(key("Enter"))).toBe(true);
  });

  test.each([
    ["other key", key("a")],
    ["composing", key("Enter", { isComposing: true })],
    ["Shift", key("Enter", { shiftKey: true })],
    ["command key", key("Enter", { metaKey: true })],
    ["Ctrl", key("Enter", { ctrlKey: true })],
    ["Alt", key("Enter", { altKey: true })],
  ])("rejects other keys (%s)", (_case, event) => {
    expect(isPlainEnter(event)).toBe(false);
  });
});

describe("isSaveShortcut", () => {
  test.each([
    ["command key on Apple devices", key("Enter", { metaKey: true }), true],
    ["Ctrl elsewhere", key("Enter", { ctrlKey: true }), false],
  ])("accepts the platform's modifier (%s)", (_case, event, apple) => {
    expect(isSaveShortcut(event, apple, false)).toBe(true);
  });

  test("ignores the shortcut while the command palette is open", () => {
    expect(isSaveShortcut(key("Enter", { metaKey: true }), true, true)).toBe(
      false,
    );
  });

  test("ignores the shortcut while composing", () => {
    expect(
      isSaveShortcut(
        key("Enter", { metaKey: true, isComposing: true }),
        true,
        false,
      ),
    ).toBe(false);
  });

  test("ignores Enter alone", () => {
    expect(isSaveShortcut(key("Enter"), true, false)).toBe(false);
  });
});

describe("isPreviewShortcut", () => {
  test.each([
    ["lowercase key", key("p", { metaKey: true, shiftKey: true }), true],
    ["uppercase key", key("P", { metaKey: true, shiftKey: true }), true],
    [
      "Ctrl on other devices",
      key("P", { ctrlKey: true, shiftKey: true }),
      false,
    ],
  ])(
    "accepts the platform's modifier with Shift (%s)",
    (_case, event, apple) => {
      expect(isPreviewShortcut(event, apple)).toBe(true);
    },
  );

  test.each([
    ["no modifier", key("P", { shiftKey: true }), true],
    ["no Shift on Apple devices", key("p", { metaKey: true }), true],
    ["no Shift elsewhere", key("p", { ctrlKey: true }), false],
    [
      "Ctrl on Apple devices",
      key("P", { ctrlKey: true, shiftKey: true }),
      true,
    ],
    [
      "command key elsewhere",
      key("P", { metaKey: true, shiftKey: true }),
      false,
    ],
    [
      "both on Apple devices",
      key("P", { metaKey: true, ctrlKey: true, shiftKey: true }),
      true,
    ],
    ["Alt", key("P", { metaKey: true, shiftKey: true, altKey: true }), true],
    ["other key", key("O", { metaKey: true, shiftKey: true }), true],
  ])("rejects other combinations (%s)", (_case, event, apple) => {
    expect(isPreviewShortcut(event, apple)).toBe(false);
  });

  test.each([
    ["composing", { isComposing: true }],
    ["Safari right after the commit", { keyCode: IME_KEY_CODE }],
  ])(
    "ignores the shortcut during input method composition (%s)",
    (_case, composing) => {
      expect(
        isPreviewShortcut(
          key("P", { metaKey: true, shiftKey: true, ...composing }),
          true,
        ),
      ).toBe(false);
    },
  );

  test("ignores the shortcut while the key is held down", () => {
    expect(
      isPreviewShortcut(
        key("P", { metaKey: true, shiftKey: true, repeat: true }),
        true,
      ),
    ).toBe(false);
  });
});
