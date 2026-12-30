import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// macOS に `setsid` はないので、同じ働き(新しいグループの長にして、終わりを待つ)のものを置く。
const SETSID = `#!/usr/bin/perl
use POSIX;
shift;
my $pid = fork();
if ($pid == 0) { setsid(); exec @ARGV; }
waitpid($pid, 0);
exit(($? & 127) ? ($? & 127) : ($? >> 8));
`;

/**
 * VM の代わりに、この Mac でコマンドを動かす、偽の `sbx exec` を置く。
 *
 * 環境変数は、本物と同じく、標準入力で渡されたものと、VM のもの(ここでは `PATH` だけ)だけになる。
 * VM の `/dev/shm` の代わりには、`folder` を使う。
 * 呼ばれた引数は、`folder` の `sbx-calls` に、1回を1行で控える。
 * 動いている `sbx` のプロセスグループの番号は、`folder` の `sbx-group` に控える。`sbx` だけが落ちた場面を作るために使う。
 *
 * @param folder 偽のコマンドを置くフォルダ。VM の中の `PATH` の先頭にもなる。
 * @param name 受ける VM の名前。
 * @returns 偽の `sbx` のパス。
 */
export function placeFakeSbx(folder: string, name: string): string {
  const place = (file: string, body: string) => {
    const path = join(folder, file);
    writeFileSync(path, body);
    chmodSync(path, 0o755);
    return path;
  };
  place("setsid", SETSID);
  return place(
    "sbx",
    `#!/bin/sh
echo "$*" | tr '\\n' ' ' >> "${folder}/sbx-calls"; echo >> "${folder}/sbx-calls"
echo $$ > "${folder}/sbx-group"
reads_env=
while [ "$1" != "${name}" ]; do
  case "$1" in
    --env-file) reads_env=1 ;;
    --workdir) [ -d "$2" ] && workdir=$2 ;;
  esac
  shift
done
shift
exec /usr/bin/perl -e '
  my ($reads, $dir, $path, $shm) = splice(@ARGV, 0, 4);
  %ENV = (PATH => $path);
  if ($reads) {
    while (<STDIN>) { chomp; my ($key, $value) = split(/=/, $_, 2); $ENV{$key} = $value; }
  }
  s{^/dev/shm}{$shm} for @ARGV;
  chdir($dir);
  exec @ARGV;
' "$reads_env" "\${workdir:-/}" "${folder}:/usr/bin:/bin" "${folder}" "$@"
`,
  );
}
