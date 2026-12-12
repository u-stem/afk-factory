import { beforeAll, describe, expect, test } from "bun:test";

import type { LocalNames } from "@/server/domain/local-names";
import {
  parseMarkdown,
  spanOf,
  walk,
} from "@/server/infrastructure/markdown/markdown-tree";
import {
  renderLikeGithub,
  visibleMentions,
} from "@/server/infrastructure/markdown/post-markdown.test-support";
import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

// 差分のテスト。敵意のある Markdown を、文法から作って、書き換えた後の文を、別の実装(micromark の HTML 描画)で描画する。
// 描画した HTML に、コードとリンクの外の `@名前` が残らないことを確かめる。
// 種は固定で、毎回同じ文を作る。数と長さの上限で、時間を抑える。

const NAMES: LocalNames = { folders: [], userName: "" };

const SAMPLES = 1500;
const SEED = 20_260_101;

// 文を作る部品。囲み、字下げ、一覧、引用、見出し、表、あらゆる種類の HTML のブロック、リンク、定義、自動リンク、文字参照、バックスラッシュ、`@` の書き方。
const MARKDOWN_PIECES = [
  "@octocat",
  "@victim",
  "@&#117;ser",
  "&#64;victim",
  "&#x40;victim",
  "&commat;victim",
  "\\@name",
  "@acme/web",
  "react@18",
  "a@example.com",
  "_@x_",
  "~@x~",
  "```",
  "```suggestion",
  "~~~",
  "````",
  "    ",
  "\t",
  "- ",
  "1. ",
  "> ",
  "# ",
  "---",
  "===",
  "|a|b|\n|-|-|\n|@c|@d|",
  "[a](",
  "[a](<",
  ")",
  "[a]: ",
  "[a][b]",
  "[b]: http://x/@y",
  "![i](u)",
  "![i][b]",
  "<http://x/@y>",
  "http://x/@y",
  "www.x.com/@y",
  "`",
  "``",
  "\n",
  "\n",
  "\n\n",
  " ",
  "text",
  "テキスト",
  "&amp;",
  "&#64",
  "\\",
  "*",
  "_",
  "~",
  "/approve",
  "bors r+",
  "https://@octocat",
  "@",
  "octocat",
  "@@octocat",
  "&#64;",
  "&#x40",
  "&#0;",
  "&nonexistent;",
  "**",
  '[x]: <@octocat> "t @victim"',
  '[a](u "@victim")',
  "> > ",
  "+ ",
  "2) ",
  "- [ ] ",
  "|",
  ":-:",
  "[^1]",
  "[^1]: ",
  "$@x$",
  "ok to test",
];

// HTML の部品。タグ、コメント、宣言、処理命令、CDATA、画像のタグ、閉じていないタグ。
const HTML_PIECES = [
  "<div>",
  "</div>",
  "<details>",
  "<summary>",
  "<pre>",
  "</pre>",
  "<style>",
  "<script>",
  "<textarea>",
  "<!--",
  "-->",
  "<!---->",
  "<?x>",
  "?>",
  "<![CDATA[",
  "]]>",
  "<!DOCTYPE x>",
  '<a href="x">',
  "<code>",
  "</code>",
  "<b @victim>",
  "<a@@victim>",
  "<img src=x>",
  "<picture><source srcset=y>",
  "<foo",
  "<foo>",
  "</foo>",
  "<x-y>",
  "<!-->",
  "<!--->",
  "<",
  ">",
  '"',
];

// 疑似乱数。種から同じ並びを作る(mulberry32)。
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function sample(
  next: () => number,
  pieces: readonly string[],
  length: number,
): string {
  let out = "";
  for (let index = 0; index < length; index += 1) {
    const piece = pieces[Math.floor(next() * pieces.length)] ?? "";
    // 部品の間に、空白、改行、なしを混ぜる。
    out += piece + ["", " ", "\n", ""][Math.floor(next() * 4)];
  }
  return out;
}

function generate(
  count: number,
  pieces: readonly string[],
  seed: number,
): readonly string[] {
  const next = random(seed);
  return Array.from({ length: count }, () =>
    sample(next, pieces, 3 + Math.floor(next() * 12)),
  );
}

// コードの節の、元の文での書き方。囲みの全体と、バッククォートの範囲の全体。末尾の空白は、書き換えが除く。
function codeSources(text: string): readonly string[] {
  const sources: string[] = [];
  walk(parseMarkdown(text), (node) => {
    const span = spanOf(node);
    if (span !== null && (node.type === "code" || node.type === "inlineCode")) {
      sources.push(text.slice(span.start, span.end));
      return false;
    }
    return true;
  });
  return sources;
}

type Result = {
  readonly input: string;
  readonly output: string;
  readonly settled: boolean;
};

describe("post markdown (fuzz)", () => {
  let all: readonly Result[] = [];
  let withoutHtml: readonly Result[] = [];

  beforeAll(() => {
    const run = (input: string): Result => {
      const prepared = preparePostText(input, NAMES);
      return { input, output: prepared.text, settled: prepared.settled };
    };
    all = generate(SAMPLES, [...MARKDOWN_PIECES, ...HTML_PIECES], SEED).map(
      run,
    );
    withoutHtml = generate(SAMPLES, MARKDOWN_PIECES, SEED + 1)
      .filter((input) => !input.includes("<") && !input.includes("-->"))
      .map(run);
  });

  test("a settled text shows no mention outside code and links", () => {
    const leaks = all
      .filter((result) => result.settled)
      .filter(
        (result) => visibleMentions(renderLikeGithub(result.output)).length > 0,
      )
      .map((result) => JSON.stringify(result));
    expect(leaks).toEqual([]);
  });

  test("a text is settled in almost every case", () => {
    const unsettled = all.filter((result) => !result.settled).length;
    expect(unsettled / all.length).toBeLessThan(0.02);
  });

  test("preparing a settled text again changes nothing", () => {
    const changed = all
      .filter((result) => result.settled)
      .filter(
        (result) =>
          preparePostText(result.output, NAMES).text !== result.output,
      )
      .map((result) => JSON.stringify(result));
    expect(changed).toEqual([]);
  });

  test("the code of a text without HTML stays byte for byte", () => {
    const changed = withoutHtml
      .filter((result) => result.settled)
      .filter((result) =>
        codeSources(result.input).some(
          (source) => !result.output.includes(source.trimEnd()),
        ),
      )
      .map((result) => JSON.stringify(result));
    expect(changed).toEqual([]);
  });
});
