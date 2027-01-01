import { tmpdir } from "node:os";

let folder: string | undefined;

/**
 * サーバーが落ちて残った一時フォルダを、起動のときに消す条件(`removeStaleFolders`)。OS の一時フォルダと違い、OS は片付けない。
 *
 * 古さは、いちばん長く使うもの(VM のひな形作り)より、十分に長くする。
 */
export const PRIVATE_TEMP_LEFTOVERS = {
  names: /^afk-[a-z-]+-[A-Za-z0-9]{6}$/,
  staleMs: 24 * 60 * 60 * 1000,
} as const;

/**
 * サーバー自身が使う一時フォルダを決める。サーバーが、起動のときに1回だけ呼ぶ。
 *
 * @param dir フォルダの絶対パス。本人だけが読み書きでき、囲いの中のコマンドからは届かない場所にする。undefined なら、決めていないことに戻す。
 */
export function usePrivateTemp(dir: string | undefined): void {
  folder = dir;
}

/**
 * サーバー自身が使う一時フォルダを返す。一時ファイルの置き場と、作業フォルダの要らない子のプロセスの作業フォルダに使う。
 *
 * OS の一時フォルダ(`os.tmpdir()`)は使わない。囲いの中で動くリポジトリのコマンドも、そこに書けるためである。
 * そこに置いた git の設定や PR の本文は、サーバーが読む前に、書き換えられうる。
 * 直に使うと、`src/architecture.medium.test.ts` が断る。
 *
 * @returns フォルダの絶対パス。決めていなければ(部品だけを動かすテスト)、OS の一時フォルダ。
 */
export function privateTemp(): string {
  return folder ?? tmpdir();
}
