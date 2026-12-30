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
 * 環境変数は、本物と同じく、渡されたファイルのものと、VM のもの(ここでは `PATH` だけ)だけになる。
 * 呼ばれた引数は、`folder` の `sbx-calls` に、1回を1行で控える。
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
env_file=/dev/null
while [ "$1" != "${name}" ]; do
  case "$1" in
    --env-file) env_file=$2 ;;
    --workdir) [ -d "$2" ] && workdir=$2 ;;
  esac
  shift
done
shift
exec /usr/bin/perl -e '
  my ($file, $dir, $path) = splice(@ARGV, 0, 3);
  open(my $lines, "<", $file);
  %ENV = (PATH => $path);
  while (<$lines>) { chomp; my ($key, $value) = split(/=/, $_, 2); $ENV{$key} = $value; }
  chdir($dir);
  exec @ARGV;
' "$env_file" "\${workdir:-/}" "${folder}:/usr/bin:/bin" "$@"
`,
  );
}
