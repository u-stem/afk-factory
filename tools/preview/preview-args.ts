/**
 * `bun preview` の `--port` の指定を読み、起動したときに出す文を作る。
 */

import { isRealFactoryPort, REAL_FACTORY_PORTS } from "@tools/dev/port";

const MAX_PORT = 65_535;

/**
 * `--port` の指定を読む。
 *
 * サーバーを起動する前に呼ぶ。誤りで、見本を作る時間を無駄にしないため。
 *
 * @param value `parseArgs` が返した `--port` の値。
 * @returns 待ち受けるポート。指定がなければ undefined で、OS が空きポートを選ぶ。
 * @throws 1から65535の10進数でないとき、本物のファクトリーのポートのとき。
 */
export function parsePreviewPort(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  // Number() は空白、指数、16進数も受け入れる。10進数の数字だけに絞る。
  const port =
    typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`--port must be an integer from 1 to ${MAX_PORT}`);
  }
  if (isRealFactoryPort(port)) {
    throw new Error(
      `--port must not be ${REAL_FACTORY_PORTS.first} to ${REAL_FACTORY_PORTS.last}: those are the ports of the real factory`,
    );
  }
  return port;
}

/** 置き場のパスと、見本の ID に差し替えたパス。 */
export type PreviewPath = {
  readonly template: string;
  readonly path: string;
};

/**
 * 起動したときに出す文を作る。
 *
 * 1行目に、基準の URL を出す。その後に、置き場のパスと、開けるパスを並べる。
 *
 * @param url サーバーが出した URL。末尾の `/` は除く。
 * @param paths 置き場のパスと、見本の ID に差し替えたパスの並び。
 * @returns 出す行の並び。
 */
export function formatPreviewReport(
  url: string,
  paths: readonly PreviewPath[],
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
