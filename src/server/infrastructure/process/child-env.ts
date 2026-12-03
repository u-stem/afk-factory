// サーバーの環境から、子のプロセスに写す変数。
// トークンや SSH のエージェント(`GH_TOKEN`、`ANTHROPIC_API_KEY`、`SSH_AUTH_SOCK` など)は写さない。
// 子に権限を渡すときは、呼ぶ側が `extra` で明示する。
const PASSED_THROUGH = ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SHELL"];

/**
 * 子のプロセスに渡す環境変数を、許したものだけで組み立てる。
 *
 * @param base サーバーの環境(`process.env`)。`PATH`、`HOME`、`USER`、`LANG`、`TMPDIR`、`SHELL` だけを写す。
 *   値のない変数は写さない。
 * @param extra 足す変数。`base` から写した同じ名前の変数より優先する。
 * @returns 子に渡す環境変数のすべて。
 */
export function childEnv(
  base: Readonly<Record<string, string | undefined>>,
  extra: Readonly<Record<string, string>>,
): Record<string, string> {
  const passed: Record<string, string> = {};
  for (const name of PASSED_THROUGH) {
    const value = base[name];
    if (value !== undefined) passed[name] = value;
  }
  return { ...passed, ...extra };
}
