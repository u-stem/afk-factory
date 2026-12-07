import { describe, expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  DOC_IMAGE_EXTENSION,
  DOC_IMAGES,
  DOC_IMAGES_DIR,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_BYTES,
} from "./docs-images";
import { masksSchema } from "./masks";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const IMAGES_DIR = join(REPO_ROOT, DOC_IMAGES_DIR);
const UI_DOCS_DIR = join(REPO_ROOT, "docs", "ui");

const names = DOC_IMAGES.map((image) => image.name);

const storedFiles = readdirSync(IMAGES_DIR).filter((file) =>
  file.endsWith(DOC_IMAGE_EXTENSION),
);

// 画面の文書が埋め込んでいる画像の名前。`./images/<名前>.webp` の形の参照を拾う。
async function embeddedNames(): Promise<Set<string>> {
  const found = new Set<string>();
  const pattern = /\.\/images\/([^\s)"'<>]+)\.webp/g;
  for (const file of readdirSync(UI_DOCS_DIR)) {
    if (!file.endsWith(".md")) continue;
    const text = await Bun.file(join(UI_DOCS_DIR, file)).text();
    for (const match of text.matchAll(pattern)) {
      if (match[1] !== undefined) found.add(match[1]);
    }
  }
  return found;
}

describe("the kept images", () => {
  test.each(names.map((name) => [name]))("%s exists", (name) => {
    expect(storedFiles).toContain(`${name}${DOC_IMAGE_EXTENSION}`);
  });

  test("have no file outside the set", () => {
    const extra = storedFiles.filter(
      (file) => !names.includes(file.slice(0, -DOC_IMAGE_EXTENSION.length)),
    );

    expect(extra).toEqual([]);
  });

  test.each(names.map((name) => [name]))(
    "%s is within the size cap of one image",
    (name) => {
      const size = statSync(join(IMAGES_DIR, `${name}.webp`)).size;

      expect(size).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    },
  );

  test("are within the size cap of the whole set", () => {
    const total = names.reduce(
      (sum, name) => sum + statSync(join(IMAGES_DIR, `${name}.webp`)).size,
      0,
    );

    expect(total).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
  });

  test("have masks for exactly the images in the set", async () => {
    const masks = masksSchema.parse(
      await Bun.file(join(IMAGES_DIR, "masks.json")).json(),
    );

    expect(Object.keys(masks).sort()).toEqual([...names].sort());
  });
});

describe("the screen documents", () => {
  test("embed every image in the set", async () => {
    const embedded = await embeddedNames();

    expect(names.filter((name) => !embedded.has(name))).toEqual([]);
  });

  test("embed no image outside the set", async () => {
    const embedded = await embeddedNames();

    expect([...embedded].filter((name) => !names.includes(name))).toEqual([]);
  });
});
