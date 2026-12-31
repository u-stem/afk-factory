import type { GitIdentity } from "@/server/domain/git-identity";

// 専用のホームから見せる、利用者のホームの中のもの。ホームからの相対パス。読むだけで、書けない。
// ほかは見せない。足りない道具と設定は、CI のマシンと同じように、リポジトリの `setup` で入れる。
const SHOWN = [
  // 道具の本体と、使う版の指定。ないと、`PATH` にある入口が、本体を見つけられない。
  ".asdf",
  ".config/mise",
  ".local/share/mise",
  ".pyenv",
  ".rbenv",
  ".rustup",
  ".volta",
  "Library/Caches/ms-playwright",
  // 依存を入れるときの守り(公開から日の浅い版を避けるなど)を書いた設定。
  ".bunfig.toml",
  ".config/uv",
  ".yarnrc.yml",
  "Library/Preferences/pnpm",
  // 利用者がコミットに入れないと決めたファイルの名前。ないと、エージェントがコミットに入れる。
  ".config/git/ignore",
];

// 専用のホーム(`$HOME`)を用意する。`$1` は利用者のホーム、`$2` は git の設定の文、残りは見せるもの。
// git の設定は最後に書き、用意を終えた印にする。途中で止まったら、次に続きから用意する。
const PREPARE = `[ -e "$HOME/.gitconfig" ] && exit 0
user=$1
settings=$2
shift 2
for name; do
  if [ -e "$user/$name" ] && [ ! -e "$HOME/$name" ]; then
    /bin/mkdir -p "$(/usr/bin/dirname "$HOME/$name")" || exit 1
    /bin/ln -s "$user/$name" "$HOME/$name" || exit 1
  fi
done
printf %s "$settings" > "$HOME/.gitconfig"`;

// git の設定の値。`"` と `\` のほかは、そのまま書ける(改行は、`parseGitIdentity` が断る)。
function quoted(value: string): string {
  return `"${value.replace(/["\\]/g, String.raw`\$&`)}"`;
}

/**
 * コマンドの専用のホームを用意するコマンドを作る。
 *
 * 囲いの中で動かす。続きの実行では、前のコマンドが中のフォルダをリンクに差し替えていることがあり、囲いの外で書くと、リンクの先に書いてしまうため。
 *
 * @param userHome 利用者のホーム。
 * @param author コミットの作者。
 * @returns 起動するコマンドと引数。環境変数 `HOME` に、専用のホームを渡すこと。もう用意してあれば、何もしない。
 */
export function prepareHomeArgv(
  userHome: string,
  author: GitIdentity,
): string[] {
  const settings = `[user]\n\tname = ${quoted(author.name)}\n\temail = ${quoted(author.email)}\n`;
  return ["/bin/sh", "-c", PREPARE, "afk-home", userHome, settings, ...SHOWN];
}
