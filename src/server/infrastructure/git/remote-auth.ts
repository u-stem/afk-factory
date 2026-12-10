import { ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { childEnv } from "@/server/infrastructure/process/child-env";

/**
 * ファクトリーが動かす、すべての git のコマンドに付ける設定。
 *
 * フック(post-checkout、pre-push、reference-transaction など)と fsmonitor を動かさない。
 * 複製の設定とフックは、worktree と共有され、エージェントと setup のコマンドが書き換えられるため。
 * そこに置かれたコードを、ファクトリーの git が、gh のログインを持ったまま動かさないようにする。
 * 利用者の設定の `core.hooksPath` も、同じく上書きする。
 *
 * 自動の保守(`gc --auto` と `maintenance run --auto`)も動かさない。
 * sync の fetch は、複製のオブジェクトを、複製の参照の一部しか持たない一時のリポジトリから扱う。
 * そこで保守が動くと、複製のタグや worktree からしか届かないオブジェクトを、届かないものとして消しうる。
 * 保守は裏で動き続けることもあり、プロセスの登録の外で、gh のログインを持ったまま残る。
 * `-c` の設定は git の子にも引き継がれるので、git が自分で起こす保守にも効く。
 *
 * commit-graph も読ませない(`core.commitGraph=false`)。
 * git は commit-graph の親を、オブジェクトと照らさずに信じる。
 * エージェントが複製の `objects/info` に偽のものを置けば、残るプロセスの git が、偽の履歴をたどる。
 * graft のファイルを読ませない環境変数(`GIT_GRAFT_FILE`)は、`gitEnv` が足す。
 * そのときの、graft が廃止の予定という助言は、標準エラーを汚すので出させない(`advice.graftFileDeprecated=false`)。
 */
export const FACTORY_GIT_CONFIG = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "gc.auto=0",
  "-c",
  "maintenance.auto=false",
  "-c",
  "core.commitGraph=false",
  "-c",
  "advice.graftFileDeprecated=false",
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
 * `GIT_GRAFT_FILE=/dev/null` で、複製の `info/grafts` を読ませない。エージェントが書いた graft で、履歴を偽らせないため。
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
    GIT_GRAFT_FILE: "/dev/null",
    LC_ALL: "C",
    ...extra,
  });
}
