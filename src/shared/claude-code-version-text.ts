/** 版の前に書く、製品名。 */
export const CLAUDE_CODE_NAME = "Claude Code";

/**
 * 起動に使った claude の版を、画面と `afkctl show` が同じ書き方で出す(`Claude Code 2.1.348、2.1.349`)。
 *
 * @param versions 使った順の版。1つ以上。何も使っていないときは、呼ぶ側が、この文を出さない。
 * @returns 製品名の後ろに、版を「、」でつないだ文字列。
 */
export function claudeCodeVersionsText(versions: readonly string[]): string {
  return `${CLAUDE_CODE_NAME} ${versions.join("、")}`;
}
