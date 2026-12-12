/**
 * 偽の claude が、作業の呼び出し(実装、直し、修正依頼)で書く、作業ログの素材。
 *
 * 作業ログのタブの画面を撮るため、本物の stream-json の形(`assistant` と `user` の行)で、文、考え、道具の呼び出しと結果を出す。
 * 内容は、エラーで終わる結果、長くて真ん中を省かれる結果、サブエージェントの中の行、結果をまだ返していない呼び出しを含む。
 * 時刻は、`assistant` の行が `timestamp` に持つ。起動の印(`system/init`)と終わりの印(`result`)の `written_at` は、`fake-claude.ts` が足す。
 */

/** 作業の呼び出しの種類。`implement` は新しく始める呼び出し、`fix` は検証の失敗を直す続きの呼び出し、`revision` は修正依頼の呼び出し。 */
export type WorkFlavor = "implement" | "fix" | "revision";

// 長い結果にするファイルの行数。ファクトリーは、4000 字を超える結果の真ん中を省くので、その長さを超える行数にする。
const LONG_SOURCE_LINES = 120;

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

/**
 * 作業の呼び出しが、起動の後に書く行を作る。
 *
 * 結果を返していない呼び出しで終わる並び(`pending`)は、進行中のまま止まる実行(`running`)が書く。
 * 終わる並びは、最後の文で終える。`result` の行は、呼び出す側が足す。
 *
 * @param input `title` は作業項目の題。`flavor` は呼び出しの種類。`pending` が真なら、最後の道具の呼び出しの結果を返さない。`now` は最初の行の時刻。
 * @returns 書く順の行。
 */
export function workLines(input: {
  readonly title: string | null;
  readonly flavor: WorkFlavor;
  readonly pending: boolean;
  readonly now: Date;
}): readonly unknown[] {
  let tick = 0;
  // 行ごとに、少しずつ時刻を進める。
  const next = () => new Date(input.now.getTime() + 1000 * tick++);
  const subject = input.title ?? "ui-check の変更";
  if (input.flavor === "fix") return fixLines(input.pending, next);
  const lines: unknown[] = [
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
        input: { file_path: "src/components/product-row.tsx" },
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
        input: { file_path: "docs/stock-badge.png" },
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
    assistantLine(
      next(),
      {
        type: "text",
        text: "行の部品に、在庫の数を足します。5 個以下のときは、数を強調します。",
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
          file_path: "src/components/product-row.tsx",
          old_string: "<span>{product.name}</span>",
          new_string:
            "<span>{product.name}</span>\n<span data-low={product.stock <= 5}>{product.stock}</span>",
        },
      },
      null,
    ),
    resultLine(
      "toolu_fake_edit_1",
      "The file src/components/product-row.tsx has been updated.",
      false,
    ),
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_bash_1",
        name: "Bash",
        input: {
          command: "bun test src/components/product-row.test.tsx",
          description: "行の部品のテストを流す",
        },
      },
      null,
    ),
    resultLine(
      "toolu_fake_bash_1",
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
  ];
  if (input.pending) {
    lines.push(
      assistantLine(
        next(),
        {
          type: "tool_use",
          id: "toolu_fake_bash_2",
          name: "Bash",
          input: {
            command: "bun test src/components/product-row.test.tsx",
            description: "行の部品のテストを、もう一度流す",
          },
        },
        null,
      ),
    );
    return lines;
  }
  lines.push(
    assistantLine(
      next(),
      {
        type: "tool_use",
        id: "toolu_fake_bash_2",
        name: "Bash",
        input: {
          command: "bun test src/components/product-row.test.tsx",
          description: "行の部品のテストを、もう一度流す",
        },
      },
      null,
    ),
    resultLine(
      "toolu_fake_bash_2",
      "bun test v1.4\n\n 1 pass\n 0 fail\nRan 1 test across 1 file.",
      false,
    ),
    assistantLine(
      next(),
      { type: "text", text: "テストが通りました。変更を、コミットします。" },
      null,
    ),
  );
  return lines;
}

// 検証が通らなかった後の、続きの呼び出し。
function fixLines(pending: boolean, next: () => Date): readonly unknown[] {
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
          file_path: "src/components/product-row.tsx",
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
        "The file src/components/product-row.tsx has been updated.",
        false,
      ),
    );
  }
  return lines;
}
