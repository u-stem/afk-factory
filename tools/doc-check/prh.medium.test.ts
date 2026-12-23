import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { z } from "zod";

import { headingTitles } from "./references";

// 用語の辞書（prh.yml）が、用語集（docs/glossary.md）からずれていないことを確かめる。
// 確かめるのは、辞書の「あるべき語」が、用語集の見出しの語であること。
// prh-notation.yml は、形だけを確かめる。辞書の使われ方と限界は docs/development/testing.md の「文書の書き方」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const dictionarySchema = z.object({
  version: z.literal(1),
  rules: z.array(
    z.object({
      expected: z.string(),
      patterns: z.array(z.string()),
      prh: z.string(),
    }),
  ),
});

const dictionary = dictionarySchema.parse(
  Bun.YAML.parse(await Bun.file(join(REPO_ROOT, "prh.yml")).text()),
);

// 句読点と製品の名前の辞書（prh-notation.yml）。形が壊れていないことだけを確かめる。
const notationSchema = z.object({
  version: z.literal(1),
  rules: z
    .array(
      z.object({
        expected: z.string(),
        patterns: z.array(z.string()).optional(),
        pattern: z.string().optional(),
        prh: z.string(),
      }),
    )
    .min(1),
});

const headwords = headingTitles(
  await Bun.file(join(REPO_ROOT, "docs/glossary.md")).text(),
);

describe("prh.yml", () => {
  test.each(dictionary.rules.map(({ expected }) => [expected]))(
    "expects %s, which is a heading of the glossary",
    (expected) => {
      expect(headwords).toContain(expected);
    },
  );

  test.each(
    dictionary.rules.flatMap(({ patterns }) =>
      patterns.map((pattern) => [pattern]),
    ),
  )("does not flag %s, which is not a heading of the glossary", (pattern) => {
    expect(headwords).not.toContain(pattern);
  });
});

describe("prh-notation.yml", () => {
  test("has the shape that prh reads", async () => {
    const text = await Bun.file(join(REPO_ROOT, "prh-notation.yml")).text();

    expect(notationSchema.safeParse(Bun.YAML.parse(text)).success).toBe(true);
  });
});
