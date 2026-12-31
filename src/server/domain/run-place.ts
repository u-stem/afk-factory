import { isOneOf } from "@/server/domain/is-one-of";

/** 囲いの中のコマンドが使う場所。どれも絶対パス。 */
export type ConfinedPaths = {
  /** 作業のフォルダ。読み書きする。 */
  readonly worktree: string;
  /** 作業ごとの、リポジトリの複製。読み書きする。git の設定だけは、書かせない。共有の複製は、読ませもしない。 */
  readonly clone: string;
  /** コマンドの専用のホーム(`HOME`)。読み書きする。作業のフォルダを持つ実行ごとに1つで、利用者のホームの代わりに使わせる。 */
  readonly home: string;
  /** コマンドが、作業のフォルダの外に書くファイル(報告と録画)と、フォルダ(撮影の画像)。フォルダは、中にも書ける。 */
  readonly outputs: readonly string[];
  /** 実行の場所。中の `worktree`、`home`、`outputs` のほかは、読むだけである。書かせると、ファクトリーが囲いの外で使うファイルを、差し替えられるため。 */
  readonly runFolders: readonly string[];
};

/**
 * 実行のコマンドとエージェントを動かす場所。
 *
 * - `mac`: この Mac で、そのまま動かす
 * - `confined`: この Mac で、コマンドを囲い(`sandbox-exec`)の中で動かす。エージェント自身は囲いの外で、エージェントが動かすコマンドは囲いの中で動かす
 * - `sandbox`: `name` の VM の中で動かす。作業のフォルダは、Mac と同じ絶対パスで見える
 *
 * 省けない値として渡す。渡し忘れて、VM のはずの作業が Mac で動くことを、型で防ぐためである。
 */
export type RunPlace =
  | { readonly kind: "mac" }
  | { readonly kind: "confined"; readonly paths: ConfinedPaths }
  | { readonly kind: "sandbox"; readonly name: string };

/** 実行の記録に残す、場所の種類。意味は `RunPlace` にある。 */
export const RUN_PLACE_KINDS = [
  "mac",
  "confined",
  "sandbox",
] as const satisfies readonly RunPlace["kind"][];

export type RunPlaceKind = (typeof RUN_PLACE_KINDS)[number];

/** 保存した値が、今の場所の種類か。 */
export function isRunPlaceKind(value: string): value is RunPlaceKind {
  return isOneOf(RUN_PLACE_KINDS, value);
}

/** この Mac で動かす。 */
export const ON_MAC: RunPlace = { kind: "mac" };

/**
 * 実行を閉じ込める VM の名前。
 *
 * 続きの実行と修正の実行は、同じ作業のフォルダを使うので、VM も同じものになる。
 *
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
 */
export function sandboxNameOf(ownerId: string): string {
  return `afk-${ownerId}`;
}

/** VM の中から見た、この Mac の名前。VM の中の `127.0.0.1` は、VM 自身である。 */
export const HOST_IN_SANDBOX = "host.docker.internal";

/**
 * このサーバーの入口の URL を、実行を動かす場所から届くものにする。
 *
 * @param place 実行を動かす場所。
 * @param url `http://127.0.0.1:<ポート>` で始まる URL。
 * @returns VM なら、名前だけを `HOST_IN_SANDBOX` に替えた URL。Mac なら、そのまま。
 */
export function urlFrom(place: RunPlace, url: string): string {
  return place.kind === "sandbox"
    ? url.replace("//127.0.0.1:", `//${HOST_IN_SANDBOX}:`)
    : url;
}
