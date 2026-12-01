import { describe, expect, test } from "bun:test";
import {
  isApplePlatform,
  matchesShortcut,
  type ShortcutEvent,
  shortcutKeys,
} from "@/client/lib/shortcut";

describe("isApplePlatform", () => {
  test("detects a Mac", () => {
    expect(
      isApplePlatform(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
      ),
    ).toBe(true);
  });

  test("detects an iPad", () => {
    expect(
      isApplePlatform("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"),
    ).toBe(true);
  });

  test("rejects Windows", () => {
    expect(isApplePlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(
      false,
    );
  });

  test("rejects Linux", () => {
    expect(isApplePlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe(false);
  });
});

describe("shortcutKeys", () => {
  test("uses the command key on Apple devices", () => {
    expect(shortcutKeys("k", true)).toEqual(["⌘", "K"]);
  });

  test("uses Ctrl elsewhere", () => {
    expect(shortcutKeys("b", false)).toEqual(["Ctrl", "B"]);
  });
});

describe("matchesShortcut", () => {
  const base: ShortcutEvent = {
    key: "k",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
  };

  test("accepts the command key on Apple devices", () => {
    expect(matchesShortcut({ ...base, metaKey: true }, "k", true)).toBe(true);
  });

  test("accepts Ctrl elsewhere", () => {
    expect(matchesShortcut({ ...base, ctrlKey: true }, "k", false)).toBe(true);
  });

  test("ignores the case of the key", () => {
    expect(
      matchesShortcut({ ...base, key: "K", metaKey: true }, "k", true),
    ).toBe(true);
  });

  test("rejects Ctrl on Apple devices", () => {
    expect(matchesShortcut({ ...base, ctrlKey: true }, "k", true)).toBe(false);
  });

  test("rejects the command key elsewhere", () => {
    expect(matchesShortcut({ ...base, metaKey: true }, "k", false)).toBe(false);
  });

  test("rejects a different key", () => {
    expect(
      matchesShortcut({ ...base, key: "j", metaKey: true }, "k", true),
    ).toBe(false);
  });

  test("rejects the key without a modifier", () => {
    expect(matchesShortcut(base, "k", true)).toBe(false);
  });

  test("rejects a repeated key", () => {
    expect(
      matchesShortcut({ ...base, metaKey: true, repeat: true }, "k", true),
    ).toBe(false);
  });

  test("rejects Shift", () => {
    expect(
      matchesShortcut({ ...base, metaKey: true, shiftKey: true }, "k", true),
    ).toBe(false);
  });

  test("rejects Alt", () => {
    expect(
      matchesShortcut({ ...base, metaKey: true, altKey: true }, "k", true),
    ).toBe(false);
  });
});
