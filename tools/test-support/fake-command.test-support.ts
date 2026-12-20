// テストの偽のコマンド(`gh`、`git` など)を置く。決まりは docs/development/testing.md の「偽のコマンド」にある。

import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// macOS は、新しい実行ファイルの初回の起動だけを、数百ミリ秒かけて検査する。
// 実行するファイルをこの1つに固定し、テストごとに変わる中身は、実行ファイルでない本文に書く。
const ENTRY = join(import.meta.dir, "fake-command.sh");

/**
 * `path` に、`body` を実行する偽のコマンドを置く。すでにあれば、置き換える。
 *
 * `path` は、全テストが共有する入口へのリンクになる。`path` に直に書いたり、権限を変えたりしない。
 *
 * @param path コマンドの絶対パス。テストの一時フォルダの中に置く。本文は、隣の `<path>.body` に書く。
 * @param body `/bin/sh` のスクリプトの本文。`#!` の行は要らない。
 * @returns `path` と同じ値。
 */
export function placeFakeCommand(path: string, body: string): string {
  writeFileSync(`${path}.body`, `${body}\n`);
  rmSync(path, { force: true });
  symlinkSync(ENTRY, path);
  return path;
}
