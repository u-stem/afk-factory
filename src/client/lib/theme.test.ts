import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  getRevealRadius,
  nextTheme,
  parseThemePreference,
  resolveTheme,
  THEME_COLORS,
  THEME_STORAGE_KEY,
} from "@/client/lib/theme";

describe("nextTheme", () => {
  test("switches light to dark", () => {
    expect(nextTheme("light")).toBe("dark");
  });

  test("switches dark to light", () => {
    expect(nextTheme("dark")).toBe("light");
  });
});

describe("getRevealRadius", () => {
  test("reaches the farthest corner from the top-left", () => {
    expect(getRevealRadius({ x: 0, y: 0, width: 300, height: 400 })).toBe(500);
  });

  test("reaches the farthest corner from the bottom-right", () => {
    expect(getRevealRadius({ x: 300, y: 400, width: 300, height: 400 })).toBe(
      500,
    );
  });

  test("reaches the farthest corner from an off-center point", () => {
    expect(getRevealRadius({ x: 60, y: 80, width: 120, height: 100 })).toBe(
      100,
    );
  });
});

describe("parseThemePreference", () => {
  test("accepts light", () => {
    expect(parseThemePreference("light")).toBe("light");
  });

  test("accepts dark", () => {
    expect(parseThemePreference("dark")).toBe("dark");
  });

  test("accepts system", () => {
    expect(parseThemePreference("system")).toBe("system");
  });

  test("falls back to system for an unknown value", () => {
    expect(parseThemePreference("sepia")).toBe("system");
  });

  test("falls back to system when nothing is saved", () => {
    expect(parseThemePreference(null)).toBe("system");
  });
});

describe("resolveTheme", () => {
  test("follows a dark operating system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
  });

  test("follows a light operating system", () => {
    expect(resolveTheme("system", false)).toBe("light");
  });

  test("keeps an explicit light theme on a dark operating system", () => {
    expect(resolveTheme("light", true)).toBe("light");
  });

  test("keeps an explicit dark theme on a light operating system", () => {
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("THEME_STORAGE_KEY", () => {
  test("matches the key the inline script in index.html reads", async () => {
    const html = await Bun.file(
      join(import.meta.dir, "..", "index.html"),
    ).text();
    expect(html).toContain(`read("${THEME_STORAGE_KEY}")`);
  });
});

describe("THEME_COLORS", () => {
  const readHtml = () =>
    Bun.file(join(import.meta.dir, "..", "index.html")).text();

  test("matches the light theme-color meta in index.html", async () => {
    const html = await readHtml();
    const color =
      /name="theme-color"\s+content="([^"]+)"\s+media="\(prefers-color-scheme: light\)"/.exec(
        html,
      )?.[1];
    expect(color).toBe(THEME_COLORS.light);
  });

  test("matches the dark theme-color meta in index.html", async () => {
    const html = await readHtml();
    const color =
      /name="theme-color"\s+content="([^"]+)"\s+media="\(prefers-color-scheme: dark\)"/.exec(
        html,
      )?.[1];
    expect(color).toBe(THEME_COLORS.dark);
  });

  test("matches the colors the inline script applies", async () => {
    const html = await readHtml();
    const match = /dark\s*\?\s*"(#[0-9a-f]+)"\s*:\s*"(#[0-9a-f]+)"/.exec(html);
    expect([match?.[1], match?.[2]]).toEqual([
      THEME_COLORS.dark,
      THEME_COLORS.light,
    ]);
  });
});
