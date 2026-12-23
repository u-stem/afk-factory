import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDocumentLibrary } from "@/server/infrastructure/document-library";

let docs: string;

function write(path: string, text: string): void {
  writeFileSync(join(docs, path), text);
}

beforeEach(() => {
  docs = mkdtempSync(join(tmpdir(), "document-library-"));
  for (const folder of ["guide", "reference", "factory", "development"]) {
    mkdirSync(join(docs, folder));
  }
  write("guide/setup.md", "# 入れる");
  write("guide/auto-run.md", "# 自動進行");
  write("reference/cli.md", "# CLI");
  write("factory/limits.md", "# 上限");
  write("development/testing.md", "# テスト");
  write("README.md", "# 地図");
});

afterEach(() => {
  rmSync(docs, { recursive: true, force: true });
});

async function sectionIds(): Promise<string[]> {
  const sections = await createDocumentLibrary(docs).sections();
  return sections.map(({ id }) => id);
}

describe("createDocumentLibrary", () => {
  test("returns the guide pages by the names of their files", async () => {
    expect(await createDocumentLibrary(docs).guide()).toEqual([
      { name: "auto-run", markdown: "# 自動進行" },
      { name: "setup", markdown: "# 入れる" },
    ]);
  });

  test("returns the sections of the reference and the factory only", async () => {
    expect(await sectionIds()).toEqual([
      "factory/limits.md#上限",
      "reference/cli.md#cli",
    ]);
  });

  test("does not follow a link out of the folder", async () => {
    symlinkSync(
      join(docs, "development/testing.md"),
      join(docs, "reference/linked.md"),
    );

    expect(await sectionIds()).not.toContain("reference/linked.md#テスト");
  });

  test("ignores a file that is not Markdown", async () => {
    write("reference/notes.txt", "# メモ");

    expect(await sectionIds()).toHaveLength(2);
  });

  test("keeps what it read", async () => {
    const library = createDocumentLibrary(docs);
    const first = await library.guide();
    write("guide/setup.md", "# 変えた");

    expect(await library.guide()).toBe(first);
  });

  test("reads again after a failure", async () => {
    const library = createDocumentLibrary(join(docs, "later"));
    await library.guide().catch(() => undefined);
    mkdirSync(join(docs, "later/guide"), { recursive: true });

    expect(await library.guide()).toEqual([]);
  });
});
