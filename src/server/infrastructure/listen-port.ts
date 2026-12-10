// AFK を電話のキーパッドで打つと 2-3-5 になる。
// 本番を 23500、開発を 23501 にして、番号から用途を思い出せるようにした。
// 多くの開発サーバーが使う 3000 番台と重ならないことも狙っている。
export const PRODUCTION_PORT = 23500;
export const DEVELOPMENT_PORT = 23501;
/**
 * `bun dev` が git の worktree で使うポートの数。DEVELOPMENT_PORT の次から連続して並ぶ。
 *
 * 使うのは `tools/` だけである(`bun dev` と、本物のファクトリーのポートを避ける `bun ui-check --serve`)。
 * knip は `src/` しか見ないので、`@public` で、未使用の出力としないよう伝える。
 *
 * @public
 */
export const WORKTREE_PORT_COUNT = 8;

const MAX_PORT = 65535;

/** 環境変数の `PORT` が、整数の 0 から 65535 ではないときに投げる。 */
export class InvalidPortError extends Error {
  constructor(value: string) {
    super(
      `Invalid PORT "${value}": expected an integer from 0 to ${MAX_PORT}.`,
    );
    this.name = "InvalidPortError";
  }
}

function parsePort(value: string): number {
  // Number() は空白、指数、16進数も受け入れる。先頭の 0 は 8 進数と取り違えやすい。
  // そのため、先頭が 0 でない数字の並びか、0 だけに絞る。
  if (!/^(0|[1-9]\d{0,4})$/.test(value)) throw new InvalidPortError(value);
  const port = Number(value);
  if (port > MAX_PORT) throw new InvalidPortError(value);
  return port;
}

/**
 * 環境変数 `PORT` の指定を読む。
 *
 * サーバーと `bun dev` が、「空の `PORT` は指定なし」という同じ規則で読むための関数。
 *
 * @param env 環境変数。
 * @returns `PORT` の値。ないか空文字なら undefined。値の検証はしない。
 */
export function readPortOverride(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const value = env["PORT"];
  return value === undefined || value === "" ? undefined : value;
}

/**
 * サーバーが待ち受けるポートを決める。
 *
 * - `PORT` があれば、それを使う
 * - なければ、開発なら {@link DEVELOPMENT_PORT}、本番なら {@link PRODUCTION_PORT}
 * - 0 は OS が空きポートを割り当てる。`bun ui-check` が使う
 *
 * @param env 環境変数。空文字の `PORT` は、ないものとみなす。
 * @param development 開発モードか。`serve()` の `development` と同じ判定を渡す。
 * @returns 待ち受けるポート。
 * @throws {InvalidPortError} `PORT` の値が、ポートとして正しくないとき。
 */
export function resolveListenPort(
  env: Readonly<Record<string, string | undefined>>,
  development: boolean,
): number {
  const override = readPortOverride(env);
  if (override !== undefined) return parsePort(override);
  return development ? DEVELOPMENT_PORT : PRODUCTION_PORT;
}

/**
 * ポートを bind しようとして、使用中で失敗したときの例外かを判定する。
 *
 * `serve()` と `listen()` のどちらの失敗にも使える。
 *
 * @param error catch した値。
 */
export function isAddressInUseError(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && error.code === "EADDRINUSE"
  );
}
