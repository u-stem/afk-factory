import { describe, expect, test } from "bun:test";

import {
  isApplePlatform,
  matchesShortcut,
  type ShortcutEvent,
  shortcutKeys,
} from "@/client/lib/shortcut";

describe("isApplePlatform", () => {
  test.each([
    [
      "Mac",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    ],
    ["iPad", "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)"],
  ])("detects an Apple device (%s)", (_case, userAgent) => {
    expect(isApplePlatform(userAgent)).toBe(true);
  });

  test.each([
    ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
    ["Linux", "Mozilla/5.0 (X11; Linux x86_64)"],
  ])("rejects other platforms (%s)", (_case, userAgent) => {
    expect(isApplePlatform(userAgent)).toBe(false);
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

  test.each([
    ["command key on Apple devices", { ...base, metaKey: true }, true],
    ["Ctrl elsewhere", { ...base, ctrlKey: true }, false],
  ])("accepts the platform's modifier (%s)", (_case, event, apple) => {
    expect(matchesShortcut(event, "k", apple)).toBe(true);
  });

  test.each([
    ["Ctrl on Apple devices", { ...base, ctrlKey: true }, true],
    ["command key elsewhere", { ...base, metaKey: true }, false],
  ])("rejects the other platform's modifier (%s)", (_case, event, apple) => {
    expect(matchesShortcut(event, "k", apple)).toBe(false);
  });

  test.each([
    ["Shift", { ...base, metaKey: true, shiftKey: true }],
    ["Alt", { ...base, metaKey: true, altKey: true }],
  ])("rejects an extra modifier (%s)", (_case, event) => {
    expect(matchesShortcut(event, "k", true)).toBe(false);
  });

  test("ignores the case of the key", () => {
    expect(
      matchesShortcut({ ...base, key: "K", metaKey: true }, "k", true),
    ).toBe(true);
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
});
