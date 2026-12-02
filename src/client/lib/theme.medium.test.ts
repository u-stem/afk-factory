import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { THEME_COLORS, THEME_STORAGE_KEY } from "@/client/lib/theme";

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
