import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  getRevealRadius,
  nextTheme,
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

describe("THEME_STORAGE_KEY", () => {
  test("matches the key the inline script in index.html reads", async () => {
    const html = await Bun.file(
      join(import.meta.dir, "..", "index.html"),
    ).text();
    expect(html).toContain(`localStorage.getItem("${THEME_STORAGE_KEY}")`);
  });
});
