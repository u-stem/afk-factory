/** 文字に付ける装飾。色を使わないときは、どれも文字をそのまま返す。 */
export type Style = {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly red: (text: string) => string;
  readonly green: (text: string) => string;
  readonly yellow: (text: string) => string;
};

/**
 * 色を使うかを決める。
 *
 * 端末に出すときだけ使い、`--no-color` が付いているか、`NO_COLOR` が空でなければ使わない(https://no-color.org)。
 * `TERM=dumb` の端末は、制御列を解せないので使わない。
 *
 * @param isTty 出力先が端末か。パイプやファイルなら false。
 * @param env 環境変数。
 * @param noColorFlag `--no-color` が付いているか。
 */
export function colorEnabled(
  isTty: boolean,
  env: Readonly<Record<string, string | undefined>>,
  noColorFlag = false,
): boolean {
  if (!isTty || noColorFlag) return false;
  const noColor = env["NO_COLOR"];
  if (noColor !== undefined && noColor !== "") return false;
  return env["TERM"] !== "dumb";
}

function wrap(open: number, close: number): (text: string) => string {
  return (text) => `\u001b[${open}m${text}\u001b[${close}m`;
}

const PLAIN: Style = {
  bold: (text) => text,
  dim: (text) => text,
  red: (text) => text,
  green: (text) => text,
  yellow: (text) => text,
};

const COLORED: Style = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
};

/**
 * 装飾の組を返す。
 *
 * @param enabled 色を使うか(`colorEnabled`)。
 */
export function createStyle(enabled: boolean): Style {
  return enabled ? COLORED : PLAIN;
}
