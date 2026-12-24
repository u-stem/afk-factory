import { describe, expect, test } from "bun:test";

import {
  nameUsesPart,
  nameUsesPrTextLines,
  nameUsesReviewLines,
} from "@/server/application/name-uses-prompt";
import type { NameUses } from "@/server/domain/name-uses";

const USES: NameUses = {
  names: [
    {
      name: "isReady",
      places: [
        { path: "src/b.ts", line: 7 },
        { path: "src/c.ts", line: 2 },
      ],
      more: 1,
    },
    { name: "LIMITS", places: [{ path: "src/d.ts", line: 3 }], more: 0 },
  ],
  omitted: 0,
};

describe("nameUsesPart", () => {
  test("writes one name in one line", () => {
    expect(nameUsesPart(USES)).toEqual([
      {
        label: "name-uses",
        text: "isReady: src/b.ts:7, src/c.ts:2 (同じファイルに、ほか1か所)\nLIMITS: src/d.ts:3",
      },
    ]);
  });

  test("keeps a path with a line break in one line", () => {
    const [part] = nameUsesPart({
      names: [
        { name: "isReady", places: [{ path: "a\nb.ts", line: 1 }], more: 0 },
      ],
      omitted: 0,
    });

    expect(part?.text).toBe("isReady: a?b.ts:1");
  });
});

test("nameUsesPart makes no fence when every name was left out", () => {
  expect(nameUsesPart({ names: [], omitted: 2 })).toEqual([]);
});

describe.each([
  [
    "nameUsesReviewLines",
    nameUsesReviewLines,
    "壊れる場所と、合わせて直す場所を探してください。",
  ],
  [
    "nameUsesPrTextLines",
    nameUsesPrTextLines,
    "影響の範囲には、動きが変わる場所だけを書いてください。",
  ],
])("%s", (_name, lines, asked) => {
  test("tells what the list is and what to do with it", () => {
    expect(lines(USES, "n1")).toEqual([
      `- <name-uses-n1> の区切りの中は、変えた名前を、変更が触れていないファイルで使う場所です。綴りだけで集めたので、漏れも無関係な場所もあります。${asked}`,
    ]);
  });

  test("tells how many names were left out", () => {
    expect(lines({ ...USES, omitted: 3 }, "n1")[0]).toContain(
      "使う場所です(ほか3個の名前は省略)。",
    );
  });

  test("tells only the number when every name was left out", () => {
    expect(lines({ names: [], omitted: 2 }, "n1")).toEqual([
      `- 変えた名前のうち2個は、変更が触れていない、多くのファイルで使っています。使う場所は、自分で検索してください。${asked}`,
    ]);
  });

  test("adds nothing when there is no list", () => {
    expect(lines(null, "n1")).toEqual([]);
  });
});
