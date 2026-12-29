import { describe, expect, test } from "bun:test";

import { sharedLabelNoticeParts } from "@/client/features/products/lib/issue-label-notice";
import { code, plain, tight } from "@/client/lib/text-parts";

const TAIL = plain(
  "も使っています。そのリポジトリの Issue と PR はプロダクトを未定にして追加します。プロダクトごとにラベルを変えるとラベルでプロダクトが決まります。",
);

describe("sharedLabelNoticeParts", () => {
  test("returns nothing when no product shares a repository", () => {
    expect(sharedLabelNoticeParts("afk-agent", [])).toBeUndefined();
  });

  test("names the label, the product and the repository", () => {
    const parts = sharedLabelNoticeParts("afk-agent", [
      { id: "b", name: "ストア", repositories: ["acme/blog-worker"] },
    ]);

    expect(parts).toEqual([
      code("afk-agent"),
      plain(" を、"),
      code("ストア"),
      tight("（"),
      code("acme/blog-worker"),
      tight("）"),
      TAIL,
    ]);
  });

  test("lists every repository that is shared with a product", () => {
    const parts = sharedLabelNoticeParts("afk-agent", [
      { id: "b", name: "ストア", repositories: ["acme/a", "acme/b"] },
    ]);

    expect(parts?.slice(3, 8)).toEqual([
      tight("（"),
      code("acme/a"),
      plain("、"),
      code("acme/b"),
      tight("）"),
    ]);
  });

  test("lists every product that shares a repository", () => {
    const parts = sharedLabelNoticeParts("blog-agent", [
      { id: "b", name: "ストア", repositories: ["acme/a"] },
      { id: "c", name: "日記", repositories: ["acme/b"] },
    ]);

    expect(parts?.map((part) => part.text)).toEqual([
      "blog-agent",
      " を、",
      "ストア",
      "（",
      "acme/a",
      "）",
      "、",
      "日記",
      "（",
      "acme/b",
      "）",
      TAIL.text,
    ]);
  });
});
