import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import {
  allRects,
  CLOCK_PATTERN_SOURCE,
  clockSpans,
  COLLECT_MASKS,
  type MaskSet,
  masksSchema,
  RELATIVE_CONTEXT,
  shapesOf,
} from "./masks";

const spansOf = (texts: readonly string[]) =>
  clockSpans(texts, CLOCK_PATTERN_SOURCE, RELATIVE_CONTEXT);

describe("clockSpans", () => {
  test.each([
    ["2026年12月4日 10:00"],
    ["12月4日 10:00"],
    ["12月5日"],
    ["9:05"],
    ["2025年12月4日"],
    ["2025年12月4日 9:05"],
    ["1分未満"],
    ["12分"],
    ["1時間"],
    ["1時間5分"],
  ])("finds %s as one span", (clock) => {
    expect(spansOf([`前 ${clock} 後`])).toMatchObject([
      { startNode: 0, startOffset: 2, endNode: 0, endOffset: 2 + clock.length },
    ]);
  });

  test.each([
    ["$0.12"],
    ["34%"],
    ["#12"],
    ["store-web"],
    ["5時"],
    ["12/04"],
    ["3時間たっても終わらないとき"],
    ["1時間に作れる"],
    ["5時間の枠"],
  ])("finds nothing in %s", (text) => {
    expect(spansOf([text])).toEqual([]);
  });

  test("finds a span split across nodes", () => {
    expect(spansOf(["経過 12", "分"])).toMatchObject([
      { startNode: 0, startOffset: 3, endNode: 1, endOffset: 1 },
    ]);
  });

  test("starts a span in the node that holds its first character", () => {
    expect(spansOf(["a", "", "9:05"])).toMatchObject([
      { startNode: 2, startOffset: 0, endNode: 2, endOffset: 4 },
    ]);
  });

  test("ends a span in the node that holds its last character", () => {
    expect(spansOf(["9:05", "", "a"])).toMatchObject([
      { startNode: 0, startOffset: 0, endNode: 0, endOffset: 4 },
    ]);
  });

  test("finds every span in the text", () => {
    expect(spansOf(["9:05 と 10:00"])).toHaveLength(2);
  });

  test("finds the origin of a URL, the port included, as one span", () => {
    const text = "claude mcp add afk-factory http://127.0.0.1:49152/mcp";

    expect(spansOf([text])).toMatchObject([{ startOffset: 27, endOffset: 49 }]);
  });

  test("finds the origin in a URL inside a quoted value", () => {
    expect(spansOf(['  "url": "http://127.0.0.1:61234/mcp"'])).toHaveLength(1);
  });

  test("finds nothing in a URL without a port", () => {
    expect(spansOf(["https://github.com/acme/store-web"])).toEqual([]);
  });

  test("finds a UUID in a delimiter name as one span", () => {
    const id = "019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27";

    expect(spansOf([`<audit-original-title-${id}>`])).toMatchObject([
      { startOffset: 22, endOffset: 58 },
    ]);
  });

  test("does not read the digits of a UUID as times", () => {
    expect(spansOf(["019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27"])).toHaveLength(1);
  });

  test.each([
    ["a 7 digit hash", "3e8a1b6"],
    ["a 40 digit hash", "a".repeat(40)],
  ])("finds nothing in %s", (_case, text) => {
    expect(spansOf([text])).toEqual([]);
  });
});

describe("the shape of a span", () => {
  const shapeOf = (text: string) => spansOf([text])[0]?.shape;

  test.each([
    ["a date with a year and a time", "2026年12月7日 9:25", "0年0月0日 0:0"],
    ["a date and a time", "12月7日 9:25", "0月0日 0:0"],
    ["a date with a year", "2025年12月4日", "0年0月0日"],
    ["a date", "12月4日", "0月0日"],
    ["a time", "9:05", "0:0"],
  ])("replaces every run of digits with one 0 in %s", (_case, text, shape) => {
    expect(shapeOf(text)).toBe(shape);
  });

  test("does not change when only the digits change", () => {
    expect(shapeOf("1月5日 23:59")).toBe(shapeOf("12月31日 0:00"));
  });

  test("changes when the format changes", () => {
    expect(shapeOf("2026年12月7日 9:25")).not.toBe(shapeOf("12月7日 9:25"));
  });

  test.each([
    ["under a minute", "1分未満"],
    ["minutes", "5分"],
    ["hours", "2時間"],
    ["hours and minutes", "1時間5分"],
  ])("treats an elapsed time as one shape (%s)", (_case, text) => {
    expect(shapeOf(text)).toBe("<duration>");
  });

  test.each([
    ["the line under a revision's state", "修正 · 実装 · 1分"],
    [
      "the heading of a revision's attempt",
      "2回目 修正 進行中 12月5日 19:51 · 1分 · $0.00",
    ],
  ])("treats the elapsed time of %s as a duration", (_case, text) => {
    expect(spansOf([text]).map((span) => span.shape)).toContain("<duration>");
  });

  test.each([
    ["a usage window", "5時間の枠: 34%（10:52 に戻ります）"],
    ["a usage window tomorrow", "週の枠: 4%（12月8日 0:30 に戻ります）"],
    ["a pause", "利用の上限に達しました · 9:05 に解除"],
    ["a resume", "利用の上限に達しました。9:05 に再開します。"],
    ["a wait", "5時間の枠の残りを取っておくため、9:05 まで待ちます"],
    [
      "the end of a back-off",
      "GitHub への問い合わせが回数の上限に当たったためです。9:15 より後に受け取りを再開します。",
    ],
    [
      "the end of a back-off tomorrow",
      "GitHub への問い合わせが回数の上限に当たったためです。12月10日 0:05 より後に受け取りを再開します。",
    ],
  ])("treats a release time as one shape (%s)", (_case, text) => {
    expect(spansOf([text]).map((span) => span.shape)).toContain("<relative>");
  });

  test.each([
    ["with a year", "ログインしています（期限: 2027年1月15日）"],
    ["without a year", "ログインしています（期限: 12月27日）"],
    ["expiring", "ログインの期限が 12月26日 に切れます"],
  ])("treats a login expiry as one shape (%s)", (_case, text) => {
    expect(spansOf([text]).map((span) => span.shape)).toEqual(["<relative>"]);
  });

  test("keeps the shape of a time that records when something happened", () => {
    expect(shapeOf("12月5日 9:05 に受け入れました")).toBe("0月0日 0:0");
  });

  test("keeps the shape of the time a repository was checked at", () => {
    expect(shapeOf("12月8日 4:14 に確かめました")).toBe("0月0日 0:0");
  });

  test("does not change when only the characters of a UUID change", () => {
    expect(shapeOf("019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27")).toBe(
      shapeOf("019b2c4f-1111-7abc-8000-aaaaaaaaaaaa"),
    );
  });

  test("names the shape of a UUID", () => {
    expect(shapeOf("019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27")).toBe("<uuid>");
  });

  test("does not change when only the port changes", () => {
    expect(shapeOf("http://127.0.0.1:49152")).toBe(
      shapeOf("http://127.0.0.1:65001"),
    );
  });

  test("does not change when the port has another number of digits", () => {
    expect(shapeOf("http://127.0.0.1:23500")).toBe(
      shapeOf("http://127.0.0.1:9000"),
    );
  });

  test("changes when the host changes", () => {
    expect(shapeOf("http://127.0.0.1:49152")).not.toBe(
      shapeOf("http://localhost:49152"),
    );
  });

  test("looks at the text next to the span across nodes", () => {
    expect(spansOf(["期限: ", "12月27日"]).map((span) => span.shape)).toEqual([
      "<relative>",
    ]);
  });
});

describe("the end of a release time", () => {
  // 同じ行の時刻の後の文字は、時刻の幅で動くので、段落の終わりまでを1つの形にする。
  const usage = ["5時間の枠: 34%（", "10:52", " に戻ります）", "次の段落"];
  const blockEnds = [2, 2, 2, 3];

  test("reaches the end of the block that holds a release time", () => {
    expect(
      clockSpans(usage, CLOCK_PATTERN_SOURCE, RELATIVE_CONTEXT, blockEnds),
    ).toMatchObject([
      { startNode: 1, startOffset: 0, endNode: 2, endOffset: 7 },
    ]);
  });

  test("reaches the end of the node when the block ends in the node of the release time", () => {
    expect(
      clockSpans(
        ["ログインしています（期限: 12月27日）"],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
        [0],
      ),
    ).toMatchObject([{ startOffset: 14, endOffset: 21 }]);
  });

  test("keeps the span of a release time when the blocks are not given", () => {
    expect(
      clockSpans(usage, CLOCK_PATTERN_SOURCE, RELATIVE_CONTEXT),
    ).toMatchObject([{ endNode: 1, endOffset: 5 }]);
  });

  test("does not reach the end of the block for a time that records when something happened", () => {
    expect(
      clockSpans(
        ["12月5日 9:05", " に受け入れました"],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
        [1, 1],
      ),
    ).toMatchObject([{ endNode: 0, endOffset: 10 }]);
  });

  test("gives the end of the block as the tail of a time that records when something happened", () => {
    expect(
      clockSpans(
        ["12月5日 9:05", " に受け入れました"],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
        [1, 1],
      ),
    ).toMatchObject([{ tailNode: 1, tailOffset: 9 }]);
  });

  test("gives no tail when the blocks are not given", () => {
    expect(
      clockSpans(
        ["12月5日 9:05", " に受け入れました"],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
      ),
    ).toMatchObject([{ tailNode: undefined, tailOffset: undefined }]);
  });

  test("reaches the end of the block for a UUID, which wraps and moves the text after it", () => {
    expect(
      clockSpans(
        [
          "<audit-original-title-019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27>",
          " の区切りの中に、説明は",
        ],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
        [1, 1],
      ),
    ).toMatchObject([{ endNode: 1, endOffset: 12 }]);
  });

  test("does not reach the end of the block for an elapsed time", () => {
    expect(
      clockSpans(
        ["5分", " · $0.00"],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
        [1, 1],
      ),
    ).toMatchObject([{ endNode: 0, endOffset: 2 }]);
  });
});

describe("the text in the masked region, as part of the shape", () => {
  // 1つの段落(1つのノード)として、ブロックの最後までを渡す。
  const shapesOf = (text: string, noWrap: readonly boolean[] = []) =>
    clockSpans([text], CLOCK_PATTERN_SOURCE, RELATIVE_CONTEXT, [0], noWrap).map(
      (span) => span.shape,
    );

  test("changes when the wording after a time changes", () => {
    expect(shapesOf("09:41 失敗した")).not.toEqual(shapesOf("09:41 成功した"));
  });

  test("does not change when only the time changes", () => {
    expect(shapesOf("09:41 失敗した")).toEqual(shapesOf("10:05 失敗した"));
  });

  test("does not change when a time with another number of digits has the same wording", () => {
    expect(shapesOf("9:41 失敗した")).toEqual(shapesOf("10:05 失敗した"));
  });

  test("does not change when an elapsed time later in the line changes", () => {
    expect(shapesOf("12月5日 9:05 に受け入れ · 5分")[0]).toBe(
      shapesOf("12月5日 9:05 に受け入れ · 12分")[0],
    );
  });

  test("does not change when a time later in the line changes its digits", () => {
    expect(shapesOf("12月5日 9:05 に受け入れ · 10:52 に戻る")[0]).toBe(
      shapesOf("12月5日 9:05 に受け入れ · 9:03 に戻る")[0],
    );
  });

  test("changes when a time later in the line changes its format", () => {
    expect(shapesOf("12月5日 9:05 に受け入れ · 10:52 に戻る")[0]).not.toBe(
      shapesOf("12月5日 9:05 に受け入れ · 12月6日 9:03 に戻る")[0],
    );
  });

  test("changes when the wording after a UUID changes", () => {
    const id = "019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27";

    expect(shapesOf(`${id} の区切りの中に`)).not.toEqual(
      shapesOf(`${id} の区切りの外に`),
    );
  });

  test("does not change when only the UUID changes", () => {
    expect(
      shapesOf("019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27 の区切りの中に"),
    ).toEqual(shapesOf("019b2c4f-1111-7abc-8000-aaaaaaaaaaaa の区切りの中に"));
  });

  test("does not change when a UUID later in the line changes", () => {
    expect(
      shapesOf(
        "019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27 と 019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d28 の中",
      )[0],
    ).toBe(
      shapesOf(
        "019b2c4f-1111-7abc-8000-aaaaaaaaaaaa と 019b2c4f-1111-7abc-8000-bbbbbbbbbbbb の中",
      )[0],
    );
  });

  test("does not add a tail to the shape when the blocks are not given", () => {
    expect(
      clockSpans(
        ["09:41 失敗した"],
        CLOCK_PATTERN_SOURCE,
        RELATIVE_CONTEXT,
      ).map((span) => span.shape),
    ).toEqual(["0:0"]);
  });
});

describe("a UUID in text that does not wrap", () => {
  const tag = "<audit-original-title-019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27>";
  const code = [`${tag}\n元のタイトル\n</audit-original-title-x>`];
  const spans = (noWrap: readonly boolean[]) =>
    clockSpans(code, CLOCK_PATTERN_SOURCE, RELATIVE_CONTEXT, [0], noWrap);

  test("ends the mask at the end of its own line", () => {
    expect(spans([true])).toMatchObject([
      { endNode: 0, endOffset: tag.length },
    ]);
  });

  test("keeps the text of the line in the shape, without the lines below", () => {
    expect(spans([true]).map((span) => span.shape)).toEqual(["<uuid>>"]);
  });

  test("reaches the end of the block when the text wraps", () => {
    expect(spans([false])).toMatchObject([
      { endNode: 0, endOffset: code[0]?.length ?? 0 },
    ]);
  });
});

describe("COLLECT_MASKS", () => {
  test("is a script the page can parse", () => {
    const transpiler = new Bun.Transpiler({ loader: "js" });

    expect(() => transpiler.transformSync(COLLECT_MASKS)).not.toThrow();
  });

  // ページの代わりに、要素の矩形だけを持つ偽の `document` で、式を動かす。
  describe("evaluated on a page with a time, and a code element with a title", () => {
    const BOX = { left: 10, top: 20, width: 30, height: 12 };
    const SHA = "a".repeat(40);

    function element(title?: string) {
      return {
        getAttribute: (name: string) =>
          name === "title" ? (title ?? null) : null,
        getClientRects: () => [BOX],
      };
    }

    function collect(
      codes: readonly ReturnType<typeof element>[],
      scrollY = 0,
    ) {
      const page = {
        querySelectorAll: (selector: string) =>
          selector === "time"
            ? [element()]
            : selector === "code[title]"
              ? codes
              : [],
        createTreeWalker: () => ({ nextNode: () => null }),
        getAnimations: () => [],
        body: {},
      };
      return JSON.parse(
        runInNewContext(COLLECT_MASKS, {
          window: { devicePixelRatio: 1, scrollX: 0, scrollY },
          document: page,
          NodeFilter: { SHOW_TEXT: 4 },
          getComputedStyle: () => ({}),
        }),
      ).rects;
    }

    test("measures from the top of the visible area when the page is scrolled", () => {
      // 画像は、スクロールした位置の見えている範囲を撮るので、スクロールの量は足さない。
      expect(collect([], 500)[0]).toMatchObject({ y: 18 });
    });

    test("masks the time element alone when there is no commit name", () => {
      expect(collect([])).toHaveLength(1);
    });

    test("masks a code element whose title is a full commit name", () => {
      expect(collect([element(SHA)])).toHaveLength(2);
    });

    test.each([
      ["a short name", "a".repeat(7)],
      ["a name with a capital letter", `A${"a".repeat(39)}`],
      ["a name that is too long", "a".repeat(41)],
      ["text that is not a name", "レビューした版"],
    ])("does not mask a code element whose title is %s", (_case, title) => {
      expect(collect([element(title)])).toHaveLength(1);
    });

    test("does not mask a code element without a title", () => {
      expect(collect([element()])).toHaveLength(1);
    });
  });
});

describe("COLLECT_MASKS on a sentence with a time", () => {
  class FakeText {
    parentElement: unknown;
    constructor(readonly data: string) {}
  }
  // `DOMRect` と同じく、`bottom` を持つ矩形。
  type Box = ReturnType<typeof box>;
  const box = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    bottom: top + height,
  });

  // 文字のノードと、範囲(`開始ノード:位置-終了ノード:位置`)ごとの矩形を渡して、式を動かす。
  function run(
    texts: string[],
    rangeBoxes: Record<string, Box[]>,
    whiteSpace: string,
  ) {
    const block = { parentElement: null };
    const nodes = texts.map((text) => new FakeText(text));
    for (const node of nodes) node.parentElement = block;
    const page = {
      querySelectorAll: () => [],
      createTreeWalker: () => {
        let index = -1;
        return { nextNode: () => nodes[(index += 1)] ?? null };
      },
      createRange: () => {
        const range = { start: "", end: "" };
        return {
          setStart: (node: FakeText, offset: number) => {
            range.start = `${nodes.indexOf(node)}:${offset}`;
          },
          setEnd: (node: FakeText, offset: number) => {
            range.end = `${nodes.indexOf(node)}:${offset}`;
          },
          getClientRects: () => rangeBoxes[`${range.start}-${range.end}`] ?? [],
        };
      },
      getAnimations: () => [],
      body: {},
    };
    return JSON.parse(
      runInNewContext(COLLECT_MASKS, {
        window: { devicePixelRatio: 1, scrollX: 0, scrollY: 0 },
        document: page,
        NodeFilter: { SHOW_TEXT: 4 },
        Text: FakeText,
        getComputedStyle: () => ({ display: "block", whiteSpace }),
      }),
    ).clocks;
  }

  // 「12月17日 15:52」の後ろに「 に承認」が続く、1つの段落。後ろの文字は、時刻と同じ行と、折り返した次の行に、1つずつ矩形を持つ。
  function collect(options: { sameLine: Box[] }) {
    return run(
      ["12月17日 15:52", " に承認"],
      {
        "0:0-0:12": [box(10, 100, 80, 14)],
        "0:12-1:4": [...options.sameLine, box(10, 130, 60, 14)],
      },
      "normal",
    );
  }

  const afterTime = box(90, 100, 40, 14);

  test("masks the time and the text after it on the same line as one shape", () => {
    expect(collect({ sameLine: [afterTime] })[0].rects).toHaveLength(2);
  });

  test("does not mask the text that wrapped onto the next line", () => {
    expect(collect({ sameLine: [] })[0].rects).toHaveLength(1);
  });

  // `pre` の中の UUID。その行の終わりまでの範囲だけを測る。ブロックの最後までの範囲は、矩形を持たない。
  const TAG = "<t-019b2c4e-7a31-7c52-9d0f-3e8a1b6c4d27>";
  const collectInCode = (whiteSpace: string) =>
    run(
      [`${TAG}\n元のタイトル\n</t-x>`],
      { "0:3-0:40": [box(10, 100, 300, 14)] },
      whiteSpace,
    );

  test("masks only the line of a UUID in text that does not wrap", () => {
    expect(collectInCode("pre")[0].shape).toBe("<uuid>>");
  });

  test("measures the rest of the block for a UUID in text that wraps", () => {
    expect(collectInCode("normal")).toEqual([]);
  });
});

describe("masksSchema", () => {
  const rect = { x: 0, y: 4, width: 10, height: 2 };

  test("accepts the rects and the clocks of an image", () => {
    const masks = {
      "settings-light": {
        rects: [rect],
        clocks: [{ shape: "0:0", rects: [rect] }],
      },
    };

    expect(masksSchema.parse(masks)).toEqual(masks);
  });

  test("reads a masks file from before the shapes were recorded, with the clocks unknown", () => {
    expect(masksSchema.parse({ "settings-light": [rect] })).toEqual({
      "settings-light": { rects: [rect] },
    });
  });

  test.each([
    [
      "a fractional coordinate",
      { a: { rects: [{ x: 1.5, y: 0, width: 1, height: 1 }] } },
    ],
    [
      "a negative width",
      { a: { rects: [{ x: 0, y: 0, width: -1, height: 1 }] } },
    ],
    ["rects that are not a list", { a: { rects: rect } }],
    ["a clock without a shape", { a: { rects: [], clocks: [{ rects: [] }] } }],
  ])("rejects %s", (_name, masks) => {
    expect(masksSchema.safeParse(masks).success).toBe(false);
  });
});

describe("allRects", () => {
  test("joins the rects and the rects of the clocks", () => {
    const a = { x: 0, y: 0, width: 1, height: 1 };
    const b = { x: 5, y: 5, width: 1, height: 1 };
    const c = { x: 9, y: 9, width: 1, height: 1 };
    const set: MaskSet = {
      rects: [a],
      clocks: [
        { shape: "0:0", rects: [b] },
        { shape: "0:0", rects: [c] },
      ],
    };

    expect(allRects(set)).toEqual([a, b, c]);
  });

  test("returns only the rects when the clocks are unknown", () => {
    const a = { x: 0, y: 0, width: 1, height: 1 };

    expect(allRects({ rects: [a] })).toEqual([a]);
  });
});

describe("shapesOf", () => {
  test("lists the shapes in order", () => {
    const set: MaskSet = {
      rects: [],
      clocks: [
        { shape: "0:0", rects: [] },
        { shape: "<duration>", rects: [] },
      ],
    };

    expect(shapesOf(set)).toEqual(["0:0", "<duration>"]);
  });

  test("returns nothing when the clocks are unknown", () => {
    expect(shapesOf({ rects: [] })).toBeUndefined();
  });
});
