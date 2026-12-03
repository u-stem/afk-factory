// AFK を電話のキーパッドで打つと 2-3-5 になる。
// 本番を 23500、開発を 23501 にして、番号から用途を思い出せるようにした。
// 多くの開発サーバーが使う 3000 番台と重ならないことも狙っている。
export const PRODUCTION_PORT = 23500;
export const DEVELOPMENT_PORT = 23501;

const MAX_PORT = 65535;

// Bun.serve が読む順に合わせる。BUN_PORT が PORT に勝つ。
const PORT_VARIABLES: readonly string[] = ["BUN_PORT", "PORT"];

/** 環境変数のポートが、整数の 0 から 65535 ではないときに投げる。 */
export class InvalidPortError extends Error {
  constructor(variable: string, value: string) {
    super(
      `Invalid ${variable} "${value}": expected an integer from 0 to ${MAX_PORT}.`,
    );
    this.name = "InvalidPortError";
  }
}

function parsePort(variable: string, value: string): number {
  // Number() は空白、指数、16進数も受け入れるので、数字だけの文字列に絞る。
  if (!/^\d{1,5}$/.test(value)) {
    throw new InvalidPortError(variable, value);
  }
  const port = Number(value);
  if (port > MAX_PORT) throw new InvalidPortError(variable, value);
  return port;
}

/**
 * 環境変数でポートが指定されているかを調べる。
 *
 * @param env 環境変数。空文字の値は、ないものとみなす。
 * @returns 指定に使う環境変数の名前と値。どちらもなければ undefined。
 */
export function findPortOverride(
  env: Readonly<Record<string, string | undefined>>,
): { variable: string; value: string } | undefined {
  for (const variable of PORT_VARIABLES) {
    const value = env[variable];
    if (value !== undefined && value !== "") return { variable, value };
  }
  return undefined;
}

/**
 * サーバーが待ち受けるポートを決める。
 *
 * - `BUN_PORT`、`PORT` の順で、空でない最初の環境変数を使う。Bun が既定で読む順と同じ
 * - どちらもなければ、開発なら {@link DEVELOPMENT_PORT}、本番なら {@link PRODUCTION_PORT}
 * - 0 は OS が空きポートを割り当てる。`bun ui-check` が使う
 *
 * @param env 環境変数。空文字の値は、ないものとみなす。
 * @param development 開発モードか。`serve()` の `development` と同じ判定を渡す。
 * @returns 待ち受けるポート。
 * @throws {InvalidPortError} 使う環境変数の値が、ポートとして正しくないとき。
 */
export function resolveListenPort(
  env: Readonly<Record<string, string | undefined>>,
  development: boolean,
): number {
  const override = findPortOverride(env);
  if (override !== undefined) {
    return parsePort(override.variable, override.value);
  }
  return development ? DEVELOPMENT_PORT : PRODUCTION_PORT;
}

/** `serve()` がポートの使用中で失敗したときの例外かを判定する。 */
export function isAddressInUseError(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && error.code === "EADDRINUSE"
  );
}
