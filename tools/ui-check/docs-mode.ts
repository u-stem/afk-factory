/**
 * `--update-docs` と `--check-docs` の指定を読む。
 */

/** 残す画像を、撮り直して書く(`update`)か、古さを調べるだけにする(`check`)か。 */
export type DocsMode = "update" | "check";

// 撮る画面を絞る指定。残す画像の一式は決まっているので、一緒には使えない。
const NARROWING_OPTIONS = [
  "path",
  "theme",
  "accent",
  "width",
  "compare",
] as const;

/**
 * コマンドの引数から、残す画像のモードを決める。
 *
 * サーバーを起動する前に呼ぶ。組み合わせの誤りで、撮る時間を無駄にしないため。
 *
 * @param values `parseArgs` が返した値。
 * @returns モード。どちらの指定もなければ undefined。
 * @throws 両方を指定したとき、または、絞り込みの指定と組み合わせたとき。
 */
export function parseDocsMode(
  values: Record<string, unknown>,
): DocsMode | undefined {
  const update = values["update-docs"] === true;
  const check = values["check-docs"] === true;
  if (update && check) {
    throw new Error("--update-docs and --check-docs cannot be used together");
  }
  if (!update && !check) return undefined;
  const flag = update ? "--update-docs" : "--check-docs";
  const narrowing = NARROWING_OPTIONS.filter(
    (option) => values[option] !== undefined,
  ).map((option) => `--${option}`);
  if (narrowing.length > 0) {
    throw new Error(
      `${flag} cannot be combined with ${narrowing.join(", ")}: it shoots a fixed set of screens`,
    );
  }
  return update ? "update" : "check";
}
