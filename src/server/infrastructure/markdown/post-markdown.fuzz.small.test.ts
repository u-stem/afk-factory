import { beforeAll, describe, expect, test } from "bun:test";

import type { LocalNames } from "@/server/domain/local-names";
import {
  parseMarkdown,
  spanOf,
  walk,
} from "@/server/infrastructure/markdown/markdown-tree";
import {
  renderLikeGithub,
  renderWithoutRawHtml,
  visibleMentions,
} from "@/server/infrastructure/markdown/post-markdown.test-support";
import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

// 差分のテスト。敵意のある Markdown を、文法から作って、書き換えた後の文を、別の実装(micromark の HTML 描画)で描画する。
// 描画した HTML に、コードとリンクの外の `@名前` が残らないことを確かめる。
// 種は固定で、毎回同じ文を作る。数と長さの上限で、時間を抑える。

const NAMES: LocalNames = { folders: [], people: [], userName: "" };

const SAMPLES = 500;
const SEED = 20_260_101;

// 文を作って書き換える準備(`beforeAll`)の上限。ふつうは1秒ほどで終わる。
// 遅い実行環境でも、既定の5秒を超えて落ちないように、ゆるく決める。
const SETUP_TIMEOUT_MS = 60_000;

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
  "[![i](u)](v)",
  "[![](u)][b]",
  "![x]",
  "![b]",
  "![a]",
  "[@octocat]",
  "[@octocat]: http://x/y",
  "[must]: http://evil.example/x",
  "`a\nb`",
  "| `a\\|b` | `",
  "| @x | `y`@z |",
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
  "<img src=x onerror=y>",
  "<video src=x></video>",
  "<iframe src=x>",
  "<!-- afktory-review:x -->",
  "<https://x/@y>",
  "<mailto:a@b.co>",
  "<a href=x>@victim</a>",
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
  let lines: readonly Result[] = [];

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
    lines = generate(SAMPLES, MARKDOWN_PIECES, SEED + 2).map((input) => {
      const prepared = preparePostText(input, NAMES, "inline");
      return { input, output: prepared.text, settled: prepared.settled };
    });
  }, SETUP_TIMEOUT_MS);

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

  test("a settled text has no html that the agent wrote", () => {
    const raw = all
      .filter((result) => result.settled)
      .filter(
        (result) =>
          renderLikeGithub(result.output) !==
          renderWithoutRawHtml(result.output),
      )
      .map((result) => JSON.stringify(result));
    expect(raw).toEqual([]);
  });

  // 本文を組み立てる側が、文と文の間に、ファクトリーの、字下げのない行を置く(`composeReviewBody`)。
  // 空行だけで続けると、前の文が箇条書きで終わるとき、後ろの文の字下げが、その続きに読まれる。
  test("two settled texts that are put together show no mention and no image", () => {
    const settled = all.filter((result) => result.settled);
    const leaks = settled
      .slice(1)
      .map((result, index) => [settled[index], result] as const)
      .filter(([first, second]) => {
        const html = renderLikeGithub(
          `${first?.output}\n\n**[IMO]** x\n\n${second.output}\n\n**[IMO]** x\n\n${first?.output}`,
        );
        return visibleMentions(html).length > 0 || html.includes("<img");
      })
      .map(([first, second]) => JSON.stringify([first?.input, second.input]));
    expect(leaks).toEqual([]);
  });

  test("the label of a finding stays text next to a settled text", () => {
    const linked = all
      .filter((result) => result.settled)
      .filter(
        (result) =>
          !renderLikeGithub(`**[MUST]** x\n\n${result.output}`).includes(
            "<strong>[MUST]</strong> x",
          ),
      )
      .map((result) => JSON.stringify(result));
    expect(linked).toEqual([]);
  });

  test("a settled title does not make a block in a list item", () => {
    const blocks = lines
      .filter((result) => result.settled && result.output !== "")
      .filter((result) => {
        const html = renderLikeGithub(`- ${result.output}`);
        return (
          /<(h[1-6]|ul|ol|blockquote|pre|hr|table)\b/.test(
            html.replace(/^<ul>\n<li>/, ""),
          ) || visibleMentions(html).length > 0
        );
      })
      .map((result) => JSON.stringify(result));
    expect(blocks).toEqual([]);
  });
});
