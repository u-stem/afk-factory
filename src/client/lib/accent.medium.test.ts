import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  ACCENT_IDS,
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT,
} from "@/client/lib/accent";

describe("inline script in index.html", () => {
  const readHtml = () =>
    Bun.file(join(import.meta.dir, "..", "index.html")).text();

  test("reads the same storage key", async () => {
    const html = await readHtml();
    expect(html).toContain(`read("${ACCENT_STORAGE_KEY}")`);
  });

  test("allows the same accents in the same order", async () => {
    const html = await readHtml();
    const list = /const accents = \[([^\]]*)\]/.exec(html)?.[1] ?? "";
    const ids = Array.from(list.matchAll(/"([a-z]+)"/g), (match) => match[1]);
    expect(ids).toEqual([...ACCENT_IDS]);
  });

  test("falls back to the same default", async () => {
    const html = await readHtml();
    const fallback =
      /accents\.includes\(accent\)\s*\?\s*accent\s*:\s*"([a-z]+)"/.exec(
        html,
      )?.[1];
    expect(fallback).toBe(DEFAULT_ACCENT);
  });
});
