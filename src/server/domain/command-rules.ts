/** コマンドの長さの上限。設定のコマンドと、`CLAUDE.md` の案のコマンドが、同じ値を読む。 */
export const COMMAND_LENGTH_LIMIT = 200;

// コマンドは、印字できる ASCII(0x20〜0x7E)だけにする。改行と制御文字を入れないため。
// 空白だけのコマンドも断るので、空白でない文字を1つ以上求める。
export const COMMAND_PATTERN = /^ *[\x21-\x7E][\x20-\x7E]*$/;

// シェルが特別に扱う記号。含むコマンドは、エージェントの案に入れない(人が必要なら手で足す)。
// `~` は利用者のホームに展開され、worktree の外に届くので含める。グロブ(`*`、`?`、`[`、`]`、`{`、`}`)は含めない。
const SHELL_SYMBOLS = /[;&|$`<>()\\'"~]/;

/** コマンドが、シェルの記号を含むかを答える。 */
export function hasShellSymbols(command: string): boolean {
  return SHELL_SYMBOLS.test(command);
}
