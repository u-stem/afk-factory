/**
 * MCP の入口のツールが、共通で使う部品。ツールを分けて書くファイルが、`mcp.ts` を読み返さずに済むように、ここに置く。
 */
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { RepeatableAction } from "@/server/application/is-mcp-action-done";
import type { ConflictReason } from "@/server/presentation/conflict-reasons";

// 読むだけのツール。外の世界には触れない。
export const READ_ONLY = {
  readOnlyHint: true,
  openWorldHint: false,
} as const;

// 書き込むツールの注記。クライアントが、呼ぶ前に確認を出すかを決める。
// `destructiveHint` と `openWorldHint` がどちらも偽なら、確認なしで呼ぶクライアントがある。分け方は `docs/development/entries.md` の「ツールの注記」にある。
//
// ファクトリーの中の並びと状態だけを変える。呼んだことで、新しい仕事が生まれることも、GitHub に触れることもない。
// 一時停止は枠を空けるので、待っていたタスクが始まることがある。もともと始まるタスクなので、この呼び出しが起こす仕事には数えない。
// 失うものがなく(`destructiveHint` の既定は true なので、はっきり false にする)、呼び直しても2度目は何も変えない。
export const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

// 呼んだことで、自動進行が実行を始めるか続ける(利用の枠と金額を使い、PR を作る)か、GitHub を読み書きしうる。
export const STARTS_WORK = { ...WRITE, openWorldHint: true } as const;

// 外に出るうえに、呼ぶたびに、新しいタスクができるか、費用がかかる。
// 確かめ(`check_work_item`)は何も作らないが、読むだけのツールは確認なしで呼ばれうるので、書き込みにする。
export const STARTS_WORK_EACH_TIME = {
  ...STARTS_WORK,
  idempotentHint: false,
} as const;

// やり直し。残してある作業のフォルダとブランチを消し、どのツールでも戻せない。
// 2度目の呼び出しは、もう戻したタスクと、間に実行してまた失敗したタスクを区別できないので、`idempotentHint` は false にする。
export const DISCARDS_AND_STARTS_WORK = {
  ...STARTS_WORK_EACH_TIME,
  destructiveHint: true,
} as const;

// タスクを一覧から消すか、動いている実行を中止する。呼び直しても、2度目は何も変えない。
export const DESTRUCTIVE = { ...WRITE, destructiveHint: true } as const;

// 作業のフォルダを片付けてタスクを終え、GitHub の Issue を閉じうる。どのツールでも戻せない。
// 呼び直しは、同じ値なら何も変えない。
export const CLOSES_FOR_GOOD = {
  ...STARTS_WORK,
  destructiveHint: true,
} as const;

// タスクの指定。完全な UUID か、一覧が返す通し番号(`12`、`#12`、`AFK-12`)。UUID は形だけを見て、あるかは引いて確かめる。
// 番号は、先頭が 0 でない 1 から15桁(`#` か、画面と同じ `AFK-` を付けてもよい。大文字と小文字は区別しない)。UUID は、16進の 8-4-4-4-12。
const NUMBER_PATTERN = "(?:#|[Aa][Ff][Kk]-)?[1-9][0-9]{0,14}";
const UUID_PATTERN =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

/** ツールの入力の、タスクの指定。 */
export const ITEM_REF = z
  .union([
    z.string().regex(new RegExp(`^(?:${NUMBER_PATTERN}|${UUID_PATTERN})$`)),
    z.int().positive(),
  ])
  .describe(
    "The work item: its number (12, #12, or AFK-12 as the screen shows it) or its full UUID.",
  );

/** 入力で受けたタスクの指定。 */
export type ItemRef = z.infer<typeof ITEM_REF>;

/** タスクの指定だけを受ける入力。 */
export const idInput = z.object({ id: ITEM_REF });

/** タスクも実行もないときの、失敗の本文。 */
export const NOT_FOUND = { error: "Not Found" } as const;

/**
 * 想定した失敗。API の 400、404、409 と同じ情報を、`isError` の結果で返す。
 *
 * 構造化した内容は付けない。`outputSchema` は成功の形で、v1 の SDK で作ったクライアントは、構造化した内容があれば、失敗でもそれで検査するため。
 *
 * @param body 失敗の本文。
 * @returns `isError` の結果。
 */
export function failure(body: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(body) }],
    isError: true,
  };
}

/** `registerTools` が、別のファイルのツールに渡す、呼び出しの扱い。 */
export type ToolHost = {
  /** ユースケースを呼ぶ。想定外の例外は、ログにだけ出して、内部エラーの結果にする。 */
  readonly respond: (
    run: () => CallToolResult | Promise<CallToolResult>,
  ) => Promise<CallToolResult>;
  /** タスクの指定を ID にして呼ぶ。引けなければ、タスクがないときの失敗にする。 */
  readonly withItem: (
    ref: ItemRef,
    run: (id: string) => CallToolResult | Promise<CallToolResult>,
  ) => CallToolResult | Promise<CallToolResult>;
  /** 今の状態ではできない操作の失敗。タスクの今の状態を添える。 */
  readonly conflict: (id: string, reason: ConflictReason) => CallToolResult;
  /** 成功か、理由で失敗するユースケースの結果を、ツールの結果にする。`repeatable` を渡すと、もう済んでいる操作の呼び直しは成功にする。 */
  readonly acknowledge: (
    id: string,
    result:
      | { readonly ok: true }
      | { readonly ok: false; readonly reason: ConflictReason | "not_found" },
    repeatable?: RepeatableAction,
  ) => CallToolResult;
};
