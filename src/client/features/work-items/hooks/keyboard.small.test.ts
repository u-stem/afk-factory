import { describe, expect, test } from "bun:test";
import {
  criterionKeyAction,
  isComposing,
  isPlainEnter,
  isSaveShortcut,
  type KeyEvent,
} from "@/client/features/work-items/hooks/keyboard";
import { MAX_CRITERIA_ROWS } from "@/client/features/work-items/hooks/add-form";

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

describe("criterionKeyAction", () => {
  test("inserts a row on Enter in a written row", () => {
    expect(criterionKeyAction(key("Enter"), { text: "a", rowCount: 1 })).toBe(
      "insert",
    );
  });

  test.each([
    ["composing", key("Enter", { isComposing: true }), "a", 1],
    [
      "Safari right after the commit",
      key("Enter", { keyCode: IME_KEY_CODE }),
      "a",
      1,
    ],
    ["modifier", key("Enter", { shiftKey: true }), "a", 1],
    ["blank row", key("Enter"), "  ", 1],
    ["rows at the limit", key("Enter"), "a", MAX_CRITERIA_ROWS],
  ])("does not insert a row (%s)", (_case, event, text, rowCount) => {
    expect(criterionKeyAction(event, { text, rowCount })).toBe("none");
  });

  test("removes an empty row on Backspace", () => {
    expect(
      criterionKeyAction(key("Backspace"), { text: "", rowCount: 2 }),
    ).toBe("remove");
  });

  test.each([
    ["only row", key("Backspace"), "", 1],
    ["row with text", key("Backspace"), "a", 2],
    ["row with a space", key("Backspace"), " ", 2],
    ["composing", key("Backspace", { isComposing: true }), "", 2],
    ["modifier", key("Backspace", { altKey: true }), "", 2],
  ])("does not remove the row (%s)", (_case, event, text, rowCount) => {
    expect(criterionKeyAction(event, { text, rowCount })).toBe("none");
  });

  test("ignores other keys", () => {
    expect(criterionKeyAction(key("a"), { text: "", rowCount: 2 })).toBe(
      "none",
    );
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
