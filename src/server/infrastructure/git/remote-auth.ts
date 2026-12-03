import { ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { childEnv } from "@/server/infrastructure/process/child-env";

/**
 * ファクトリーが動かす、すべての git のコマンドに付ける設定。
 *
 * フック(post-checkout、pre-push、reference-transaction など)と fsmonitor を動かさない。
 * 複製の設定とフックは、worktree と共有され、エージェントと setup のコマンドが書き換えられるため。
 * そこに置かれたコードを、ファクトリーの git が、gh のログインを持ったまま動かさないようにする。
 * 利用者の設定の `core.hooksPath` も、同じく上書きする。
 */
export const NO_REPOSITORY_CODE = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
];

/**
 * origin と話す git のコマンドにだけ付ける、git の設定。
 *
 * 1つ目の空の値で、利用者の設定の credential.helper(キーチェーンなど)をすべて外す。
 * 2つ目で、gh のログインを、そのコマンドの間だけ git に貸す。どの設定ファイルにも書かない。
 */
export const REMOTE_AUTH = [
  "-c",
  "credential.helper=",
  "-c",
  "credential.helper=!gh auth git-credential",
];

/**
 * git の子に渡す環境変数を組み立てる。
 *
 * `GIT_TERMINAL_PROMPT=0` で入力を待たせず、LC_ALL=C で標準エラーの文言を訳させない。
 * origin と話すコマンドには、gh のログインの変数も渡す。`gh auth git-credential` は git の子として動くため。
 *
 * @param base サーバーの環境(`process.env`)。
 * @param remote origin と話すコマンドか。
 * @param extra 足す変数。ほかの変数より優先する。
 * @returns 子に渡す環境変数のすべて。
 */
export function gitEnv(
  base: Readonly<Record<string, string | undefined>>,
  remote: boolean,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return childEnv(base, {
    ...(remote ? ghLoginEnv(base) : {}),
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
    ...extra,
  });
}
