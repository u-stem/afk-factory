/**
 * 偽の claude が、作業の呼び出し(実装、直し、修正依頼)で書く、作業ログの素材。
 *
 * 作業ログのタブの画面で読めるよう、本物の stream-json の形(`assistant` と `user` の行)で、文、考え、道具の呼び出しと結果を出す。
 * 内容は、エラーで終わる結果、長くて真ん中を省かれる結果、サブエージェントの中の行、画像だけの結果、説明のあるコマンドとないコマンドの並び、最初の行だけでは何をしたか分からない複数行のコマンド、説明が入力の箱に残らないほど長いコマンド、長い Markdown の報告、結果をまだ返していない呼び出し、答えを出す道具の呼び出しを含む。
 * 時刻は、`assistant` の行が `timestamp` に持つ。起動の印(`system/init`)と終わりの印(`result`)の `written_at` は、`fake-claude.ts` が足す。
 */

import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";

/** 作業の呼び出しの種類。`implement` は新しく始める呼び出し、`fix` は検証の失敗を直す続きの呼び出し、`revision` は修正依頼の呼び出し。 */
export type WorkFlavor = "implement" | "fix" | "revision";

// 長い結果にするファイルの行数。ファクトリーは、4000字を超える結果の真ん中を省くので、その長さを超える行数にする。
const LONG_SOURCE_LINES = 120;

// 長いコマンドが書き出す、段階の行数。ファクトリーは、2000字を超える入力の後ろを省くので、その長さを超える行数にする。
const LONG_COMMAND_LEVELS = 40;

/** 入力の後ろを省かれる、長いコマンドに付けた説明。コマンドの後ろにあるので、省いた入力には残らない。 */
export const LONG_COMMAND_DESCRIPTION =
  "在庫のしきい値と、段階ごとの名前を、1つのファイルの定数にまとめて、一覧と詳細の両方の部品から読めるようにする";

// 最初の道具の呼び出しの ID。サブエージェントの中の行が、親として指す。
const SUBAGENT_TOOL_ID = "toolu_fake_subagent";

/**
 * 長い結果にするための、ファイルの中身。`cat -n` の形で、字の数が省く上限を超える。
 *
 * @returns 行番号つきの、複数行の文字列。
 */
export function longSourceText(): string {
  return Array.from({ length: LONG_SOURCE_LINES }, (_, index) => {
    const number = String(index + 1).padStart(5, " ");
    return `${number}\texport const STOCK_LEVEL_${index + 1} = { name: "level-${index + 1}", threshold: ${(index + 1) * 5} };`;
  }).join("\n");
}

// 長いコマンド。ヒアドキュメントで、定数のファイルを丸ごと書く。
function longCommand(): string {
  return [
    "cat > src/lib/stock.ts <<'EOF'",
    "export const LOW_STOCK = 5;",
    ...Array.from(
      { length: LONG_COMMAND_LEVELS },
      (_, index) =>
        `export const STOCK_LEVEL_${index + 1} = { name: "level-${index + 1}", threshold: ${(index + 1) * 5} };`,
    ),
    "EOF",
  ].join("\n");
}

type Content = Record<string, unknown>;

// 1つの `assistant` の行。
function assistantLine(
  at: Date,
  content: Content,
  parentToolUseId: string | null,
) {
  return {
    type: "assistant",
    timestamp: at.toISOString(),
    parent_tool_use_id: parentToolUseId,
    message: { role: "assistant", content: [content] },
  };
}

// 道具の結果を持つ `user` の行。`content` は、文字列か、項目(文と画像など)の並び。
function resultLine(id: string, content: string | Content[], isError: boolean) {
  return {
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: id, content, is_error: isError },
      ],
    },
  };
}

// 最後の文に置く、長い Markdown の報告。見出し、太字とコードの箇条書き、囲みコード、リンク、番号つきの一覧を含む。
function reportText(subject: string): string {
  return [
    `「${subject}」を、行の部品に足して、コミットしました。コミットは \`9b26743b\` です。5個以下のときは、数を強調します。`,
    "",
    "## したこと",
    "",
    "- **`src/components/product-row.tsx`**: 在庫の数を `<span>` で出し、`LOW_STOCK` 以下のときは `data-low` を付けた",
    "- **`src/components/product-row.test.tsx`**: 数の表示と、強調の印を確かめるテストを足した",
    "- **`src/lib/stock.ts`**: 強調のしきい値を、定数の `LOW_STOCK` にした",
    "",
    "## 確かめたこと",
    "",
    "```bash",
    "bun test src/components/product-row.test.tsx",
    "# 3 pass, 0 fail",
    "```",
    "",
    "型検査と lint も通りました。強調の考え方は、[在庫の表示の方針](https://example.com/docs/stock-badge) に合わせています。",
    "",
    "## 部品の変更",
    "",
    "```tsx",
    "<span data-low={product.stock <= LOW_STOCK}>{product.stock}</span>",
    "```",
    "",
    "## 見てほしい点",
    "",
    "1. 強調のしきい値(5個)は、仕様に書かれていないので、定数にしました",
    "2. 在庫が 0 のときの表示は、今は「0」のままです",
    "3. 一覧の列の幅は、数字が入っても変わりません",
    "",
    "## 残したこと",
    "",
    "- 在庫が 0 のときに「売り切れ」と出すかは、決めていません",
    "- 強調の色は、既存の注意の色に合わせました",
  ].join("\n");
}

/**
 * 作業の呼び出しが、起動の後に書く行を作る。
 *
 * 結果を返していない呼び出しで終わる並び(`pending`)は、進行中のまま止まる実行(`running`)が書く。
 * 終わる並びは、長い Markdown の報告で終える。`result` の行は、呼び出す側が足す。
 *
 * 問いを書く題(`question`)の、終わる並びは、問いを最後の文に足す。
 * 本物の実行では、`result` の行の文が、最後の文と同じになるため。入力待ちのカードの文と、作業ログの最後の文が、同じ文として写る。
 *
 * @param input `title` は作業項目の題。`folder` は作業のフォルダの絶対パスで、ファイルの道具が、本物と同じく絶対パスで指すのに使う。`flavor` は呼び出しの種類。`pending` が真なら、最後の道具の呼び出しの結果を返さない。`question` は最後の文に書く問い(書かないなら null)。`now` は最初の行の時刻。
 * @returns 書く順の行。
 */
export function workLines(input: {
  readonly title: string | null;
  readonly folder: string;
  readonly flavor: WorkFlavor;
  readonly pending: boolean;
  readonly question: string | null;
  readonly now: Date;
}): readonly unknown[] {
  const lines = baseWorkLines(input);
  if (input.question === null || input.pending) return lines;
  const at = new Date(input.now.getTime() + 1000 * lines.length);
  return [
    ...lines,
    assistantLine(at, { type: "text", text: input.question }, null),
  ];
}

// 問いを足す前の、作業の呼び出しの行。
function baseWorkLines(input: {
  readonly title: string | null;
  readonly folder: string;
  readonly flavor: WorkFlavor;
  readonly pending: boolean;
  readonly now: Date;
}): readonly unknown[] {
  let tick = 0;
  // 行ごとに、少しずつ時刻を進める。
  const next = () => new Date(input.now.getTime() + 1000 * tick++);
  const subject = input.title ?? "偽の claude の変更";
  const { folder } = input;
  if (input.flavor === "fix") return fixLines(folder, input.pending, next);
  const bash = (
    id: string,
    command: string,
    description: string | null,
    output: string | null,
    isError = false,
  ): unknown[] => [
    assistantLine(
      next(),
      {
        type: "tool_use",
        id,
        name: "Bash",
        input: description === null ? { command } : { command, description },
      },
      null,
    ),
    ...(output === null ? [] : [resultLine(id, output, isError)]),
  ];
  const explored: unknown[] = [
    assistantLine(
      next(),
      {
        type: "thinking",
        thinking: `「${subject}」を実装する。\nまず、関係する部品を探して、今の作りを読む。`,
      },
      null,
    ),
    assistantLine(
      next(),
      {
        type: "text",
        text:
          input.flavor === "revision"
            ? "修正の依頼を読みました。依頼の内容に合わせて、該当の部品を直します。"
            : "作業項目の内容を確かめました。関係する部品を探して、変更する場所を決めます。",
      },
      null,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_grep_1",
        name: "Grep",
        input: { pattern: "ProductRow", path: "src", output_mode: "content" },
      },
      null,
    ),
    resultLine(
      "toolu_fake_grep_1",
      "src/components/product-row.tsx:12:export function ProductRow({ product }: Props) {\nsrc/components/product-list.tsx:30:  <ProductRow key={product.id} product={product} />",
      false,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_read_1",
        name: "Read",
        input: { file_path: `${folder}/src/components/product-row.tsx` },
      },
      null,
    ),
    resultLine("toolu_fake_read_1", longSourceText(), false),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: SUBAGENT_TOOL_ID,
        name: "Task",
        input: {
          description: "既存のテストの書き方を調べる",
          subagent_type: "Explore",
        },
      },
      null,
    ),
    assistantLine(
      next(),
      {
        type: "text",
        text: "テストは、部品の隣の `*.test.tsx` に置かれています。",
      },
      SUBAGENT_TOOL_ID,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_glob_1",
        name: "Glob",
        input: { pattern: "src/components/*.test.tsx" },
      },
      SUBAGENT_TOOL_ID,
    ),
    resultLine(
      "toolu_fake_glob_1",
      "src/components/product-row.test.tsx",
      false,
    ),
    resultLine(
      SUBAGENT_TOOL_ID,
      "テストは、部品の隣の `*.test.tsx` に置かれています。",
      false,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_read_2",
        name: "Read",
        input: { file_path: `${folder}/docs/stock-badge.png` },
      },
      null,
    ),
    // 画像だけの結果。文でない中身を省いたことが、箱の外に出る。
    resultLine(
      "toolu_fake_read_2",
      [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "AAAA" },
        },
      ],
      false,
    ),
  ];
  const implemented: unknown[] = [
    assistantLine(
      next(),
      {
        type: "text",
        text: "行の部品に、在庫の数を足します。5個以下のときは、数を強調します。",
      },
      null,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_edit_1",
        name: "Edit",
        input: {
          file_path: `${folder}/src/components/product-row.tsx`,
          old_string: "<span>{product.name}</span>",
          new_string:
            "<span>{product.name}</span>\n<span data-low={product.stock <= 5}>{product.stock}</span>",
        },
      },
      null,
    ),
    resultLine(
      "toolu_fake_edit_1",
      `The file ${folder}/src/components/product-row.tsx has been updated.`,
      false,
    ),
    ...bash(
      "toolu_fake_bash_1",
      "bun test src/components/product-row.test.tsx",
      "行の部品のテストを流す",
      "error: expect(received).toBe(expected)\n\nExpected: 5\nReceived: undefined\n\n(fail) ProductRow > shows the stock\n\n 0 pass\n 1 fail\nExit code 1",
      true,
    ),
    assistantLine(
      next(),
      {
        type: "text",
        text: "テストが落ちました。在庫の値を、部品の型に足してから、もう一度流します。",
      },
      null,
    ),
    // 説明のあるコマンドと、ないコマンドが、ここから13個続けて並ぶ(最後の1つは、下で足すテストの流し直し)。
    // 本物の実行では、2つの文の間に、道具の行が5から20個ほど続く。長い並びが、1つの静かな塊として読める。
    ...bash(
      "toolu_fake_bash_3",
      'grep -n -i "stock" -r src/components src/lib | head',
      null,
      "src/components/product-row.tsx:14:  <span data-low={product.stock <= 5}>{product.stock}</span>",
    ),
    ...bash(
      "toolu_fake_bash_4",
      "sed -n 1,40p src/components/product-row.tsx",
      "部品の型を確かめる",
      'import type { Product } from "@/lib/product";',
    ),
    ...bash(
      "toolu_fake_bash_5",
      "cat src/components/product-row.test.tsx; ls src/lib",
      null,
      "product.ts\nstock.ts",
    ),
    ...bash(
      "toolu_fake_bash_6",
      "sed -n 60,120p src/components/product-list.tsx; sed -n 1,30p src/lib/product.ts",
      null,
      "export type Product = { id: string; name: string; stock: number };",
    ),
    ...bash(
      "toolu_fake_bash_7",
      'grep -rn "LOW_STOCK\\|STOCK_LEVEL" src docs | head -20',
      "しきい値の名前が、すでにあるか探す",
      "",
    ),
    ...bash(
      "toolu_fake_bash_8",
      "ls -la src/components | head -30",
      null,
      "product-list.tsx\nproduct-row.test.tsx\nproduct-row.tsx",
    ),
    ...bash("toolu_fake_bash_9", longCommand(), LONG_COMMAND_DESCRIPTION, ""),
    ...bash(
      "toolu_fake_bash_10",
      "sed -i '' -E 's/product.stock <= 5/product.stock <= LOW_STOCK/' src/components/product-row.tsx",
      "しきい値を定数にする",
      "",
    ),
    ...bash(
      "toolu_fake_bash_11",
      "python3 - <<'EOF'\nfrom pathlib import Path\npath = Path('src/components/product-row.test.tsx')\npath.write_text(path.read_text().replace('stock: 5', 'stock: 3'))\nEOF",
      "テストの見本の在庫を、しきい値より小さい数に書き換えて、強調の印が付く場合も確かめられるようにする",
      "",
    ),
    ...bash("toolu_fake_bash_12", "bunx tsc --noEmit", "型検査を流す", ""),
    ...bash(
      "toolu_fake_bash_13",
      "bunx oxlint --deny-warnings src/components src/lib",
      null,
      "Found 0 warnings and 0 errors.",
    ),
    ...bash(
      "toolu_fake_bash_14",
      "git diff --stat -- src/components/product-row.tsx src/components/product-row.test.tsx src/lib/stock.ts",
      null,
      " 3 files changed, 58 insertions(+), 1 deletion(-)",
    ),
  ];
  const finished: unknown[] = [
    ...bash(
      "toolu_fake_bash_2",
      "bun test src/components/product-row.test.tsx",
      "行の部品のテストを、もう一度流す",
      "bun test v1.4\n\n 1 pass\n 0 fail\nRan 1 test across 1 file.",
    ),
    assistantLine(
      next(),
      { type: "text", text: "テストが通ったので、これからコミットします。" },
      null,
    ),
    ...bash(
      "toolu_fake_bash_commit",
      `git add -A && git commit -q -m "${subject}"`,
      null,
      "",
    ),
    assistantLine(next(), { type: "text", text: reportText(subject) }, null),
  ];
  if (input.pending) {
    // 止めたままの実行は、最後のテストの結果を待つ。
    return [
      ...explored,
      ...implemented,
      ...bash(
        "toolu_fake_bash_2",
        "bun test src/components/product-row.test.tsx",
        "行の部品のテストを、もう一度流す",
        null,
      ),
    ];
  }
  return [...explored, ...implemented, ...finished];
}

/**
 * 構造化した答えを返させる呼び出し(PR の題と本文を頼む呼び出しなど)が、答えを出すために呼ぶ道具の行を作る。
 *
 * 本物の実行では、この道具の呼び出しに、結果が続かないことがある(`read-audit.ts` の `NO_RESULT_TOOLS`)。偽の claude も、結果を書かない。
 *
 * @param input `output` は答えの値で、道具の入力になる。`now` は呼び出しの行の時刻。
 * @returns 呼び出しだけの行。
 */
export function structuredOutputLines(input: {
  readonly output: unknown;
  readonly now: Date;
}): readonly unknown[] {
  return [
    assistantLine(
      input.now,
      {
        type: "tool_use",
        id: "toolu_fake_structured",
        name: STRUCTURED_OUTPUT_TOOL,
        input: input.output,
      },
      null,
    ),
  ];
}

// 検証が通らなかった後の、続きの呼び出し。
function fixLines(
  folder: string,
  pending: boolean,
  next: () => Date,
): readonly unknown[] {
  const lines: unknown[] = [
    assistantLine(
      next(),
      {
        type: "text",
        text: "検証が通らなかったので、落ちた場所を直します。",
      },
      null,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_edit_fix",
        name: "Edit",
        input: {
          file_path: `${folder}/src/components/product-row.tsx`,
          old_string: "product.stock <= 5",
          new_string: "product.stock <= LOW_STOCK",
        },
      },
      null,
    ),
  ];
  if (!pending) {
    lines.push(
      resultLine(
        "toolu_fake_edit_fix",
        `The file ${folder}/src/components/product-row.tsx has been updated.`,
        false,
      ),
    );
  }
  return lines;
}
