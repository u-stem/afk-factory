/**
 * `--serve` と `--port` の指定を読み、起動したままにする間に出す文を作る。
 */

import {
  DEVELOPMENT_PORT,
  PRODUCTION_PORT,
  WORKTREE_PORT_COUNT,
} from "@/server/infrastructure/listen-port";

/** 撮らずに、見本を流したサーバーを起動したままにする指定。 */
export type ServeMode = {
  /** サーバーが待ち受けるポート。指定がなければ undefined で、OS が空きポートを選ぶ。 */
  readonly port: number | undefined;
};

// 撮る画面や比べる基準を決める指定。撮らないので、一緒には使えない。
const CAPTURE_OPTIONS = [
  "path",
  "theme",
  "accent",
  "width",
  "compare",
  "update-docs",
  "check-docs",
] as const;

const MAX_PORT = 65_535;

// 本物のファクトリーのポート。本番から、開発と worktree の開発サーバーの最後までを含む。
// 見本のサーバーをここに置くと、本物と取り違えて、人だけの操作を押してしまう。
const REAL_FACTORY_FIRST_PORT = PRODUCTION_PORT;
const REAL_FACTORY_LAST_PORT = DEVELOPMENT_PORT + WORKTREE_PORT_COUNT;

function parsePort(value: unknown): number {
  // Number() は空白、指数、16進数も受け入れる。10進数の数字だけに絞る。
  const port =
    typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`--port must be an integer from 1 to ${MAX_PORT}`);
  }
  if (port >= REAL_FACTORY_FIRST_PORT && port <= REAL_FACTORY_LAST_PORT) {
    throw new Error(
      `--port must not be ${REAL_FACTORY_FIRST_PORT} to ${REAL_FACTORY_LAST_PORT}: those are the ports of the real factory`,
    );
  }
  return port;
}

/**
 * コマンドの引数から、起動したままにするモードを決める。
 *
 * サーバーを起動する前に呼ぶ。組み合わせの誤りで、見本を流す時間を無駄にしないため。
 *
 * @param values `parseArgs` が返した値。
 * @returns モード。`--serve` がなければ undefined。
 * @throws `--port` だけを指定したとき、`--port` が1から65535の10進数でないとき、本物のファクトリーのポートのとき、撮る指定と組み合わせたとき。
 */
export function parseServeMode(
  values: Record<string, unknown>,
): ServeMode | undefined {
  if (values.serve !== true) {
    if (values.port !== undefined) {
      throw new Error("--port can only be used with --serve");
    }
    return undefined;
  }
  const given = CAPTURE_OPTIONS.filter(
    (option) => values[option] !== undefined,
  ).map((option) => `--${option}`);
  if (given.length > 0) {
    throw new Error(
      `--serve cannot be combined with ${given.join(", ")}: it keeps the seeded factory running and shoots nothing`,
    );
  }
  return {
    port: values.port === undefined ? undefined : parsePort(values.port),
  };
}

/** 置き場のパスと、見本の ID に差し替えたパス。 */
export type ScenePath = {
  readonly template: string;
  readonly path: string;
};

/**
 * 起動したままにしたときに出す文を作る。
 *
 * 1行目に、基準の URL を出す。その後に、置き場のパスと、開けるパスを並べる。
 *
 * @param url サーバーが出した URL。末尾の `/` は除く。
 * @param paths 置き場のパスと、見本の ID に差し替えたパスの並び。
 * @returns 出す行の並び。
 */
export function formatServeReport(
  url: string,
  paths: readonly ScenePath[],
): string[] {
  const width = Math.max(0, ...paths.map(({ template }) => template.length));
  return [
    `Serving the seeded factory at ${url.replace(/\/$/, "")}`,
    "Scene paths, opened under that URL:",
    ...paths.map(
      ({ template, path }) => `  ${template.padEnd(width)}  ${path}`,
    ),
    "Press Ctrl-C to stop.",
  ];
}
