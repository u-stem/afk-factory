/**
 * `--flow-only` の指定を読む。
 */

// 一緒には使えない指定。撮る画面や比べる基準、起動したままにする指定である。
// `--flow-only` は、撮らず、起動したままにもせず、見本の流れだけを流して終わる。
const INCOMPATIBLE_OPTIONS = [
  "serve",
  "port",
  "path",
  "theme",
  "accent",
  "width",
  "compare",
] as const;

/**
 * コマンドの引数から、見本の流れだけを流すモードかを決める。
 *
 * サーバーを起動する前に呼ぶ。組み合わせの誤りで、見本を流す時間を無駄にしないため。
 *
 * @param values `parseArgs` が返した値。
 * @returns `--flow-only` が指定されていれば true。
 * @throws `--serve`、`--port`、撮る指定のどれかと組み合わせたとき。
 */
export function parseFlowOnly(values: Record<string, unknown>): boolean {
  if (values["flow-only"] !== true) return false;
  const given = INCOMPATIBLE_OPTIONS.filter(
    (option) => values[option] !== undefined,
  ).map((option) => `--${option}`);
  if (given.length > 0) {
    throw new Error(
      `--flow-only cannot be combined with ${given.join(", ")}: it only runs the seeded flow and shoots nothing`,
    );
  }
  return true;
}
