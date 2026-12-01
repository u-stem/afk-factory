import { describe, expect, test } from "bun:test";
import { isApplePlatform, shortcutKeys } from "@/client/lib/shortcut";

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
