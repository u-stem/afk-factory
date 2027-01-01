import { describe, expect, test } from "bun:test";

import {
  nameUsesAuditLines,
  nameUsesPart,
  nameUsesPrTextLines,
  nameUsesReviewLines,
  nameUsesRevisionLines,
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
  omitted: [],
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
      omitted: [],
    });

    expect(part?.text).toBe("isReady: a?b.ts:1");
  });
});

test("nameUsesPart ends with the names whose places were left out", () => {
  expect(nameUsesPart({ names: [], omitted: ["item", "path"] })).toEqual([
    { label: "name-uses", text: "場所を省いた名前: item, path" },
  ]);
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
    "使用箇所のうち、「起こりうること」に挙げるのは、動きが変わる場所だけにしてください。",
  ],
  [
    "nameUsesRevisionLines",
    nameUsesRevisionLines,
    "直す前の PR から集めました。直しで動きが変わる場所と、合わせて直す場所がないかを確かめてください。",
  ],
  [
    "nameUsesAuditLines",
    nameUsesAuditLines,
    "見直す PR のマージのコミットで集めたので、今の行とはずれることがあります。この PR が壊した場所と、合わせて直すべきだったのに残っている場所を探してください。",
  ],
])("%s", (_name, lines, asked) => {
  test("tells what the list is and what to do with it", () => {
    expect(lines(USES, "n1")).toEqual([
      `- <name-uses-n1> の区切りの中は、変えた名前を、変更が触れていないファイルで使う場所です。綴りだけで集めたので、漏れも無関係な場所もあります。${asked}`,
    ]);
  });

  test("tells how many names have no place", () => {
    expect(lines({ ...USES, omitted: ["item", "path"] }, "n1")[0]).toContain(
      "使う場所です(ほか2個は名前だけ)。",
    );
  });

  test("adds nothing when there is no list", () => {
    expect(lines(null, "n1")).toEqual([]);
  });
});
