import { describe, expect, test } from "bun:test";

import {
  DOC_CHAPTERS,
  findDocPage,
  FIRST_DOC_SLUG,
  neighborsOf,
} from "./doc-pages";

const SLUGS = DOC_CHAPTERS.flatMap((chapter) =>
  chapter.pages.map((page) => page.slug),
);

describe("the pages of the docs", () => {
  test("start with the first page", () => {
    expect(SLUGS[0]).toBe(FIRST_DOC_SLUG);
  });

  test("have different names in the URL", () => {
    expect(new Set(SLUGS).size).toBe(SLUGS.length);
  });

  test("carry the name of their chapter", () => {
    expect(findDocPage("work-items")?.chapter).toBe("使い方");
  });
});

describe("findDocPage", () => {
  test("returns undefined for an unknown name", () => {
    expect(findDocPage("nope")).toBeUndefined();
  });
});

describe("neighborsOf", () => {
  test("walks through the pages in the order of the contents", () => {
    expect(
      SLUGS.slice(1).map((slug) => neighborsOf(slug).previous?.slug),
    ).toEqual(SLUGS.slice(0, -1));
  });

  test("has nothing before the first page", () => {
    expect(neighborsOf(FIRST_DOC_SLUG).previous).toBeUndefined();
  });

  test("has nothing after the last page", () => {
    expect(neighborsOf(SLUGS.at(-1) ?? "").next).toBeUndefined();
  });

  test("has nothing around an unknown page", () => {
    expect(neighborsOf("nope")).toEqual({
      previous: undefined,
      next: undefined,
    });
  });
});
