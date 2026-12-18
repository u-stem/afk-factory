/**
 * `bun dev` が待ち受けるポートの決め方。
 */

import {
  DEVELOPMENT_PORT,
  PRODUCTION_PORT,
  WORKTREE_PORT_COUNT,
} from "@/server/infrastructure/listen-port";

const FIRST_WORKTREE_PORT = DEVELOPMENT_PORT + 1;
const LAST_WORKTREE_PORT = FIRST_WORKTREE_PORT + WORKTREE_PORT_COUNT - 1;

/**
 * 本物のファクトリーが使うポートの範囲。本番から、開発と worktree の開発サーバーの最後までを含む。
 *
 * 見本のサーバーをここに置くと、本物と取り違えて、人だけの操作を押してしまう。
 * 見本を開くサーバー(`bun ui-check --serve` と `bun preview`)が、ここを避ける。
 */
export const REAL_FACTORY_PORTS = {
  first: PRODUCTION_PORT,
  last: LAST_WORKTREE_PORT,
} as const;

/**
 * ポートが、本物のファクトリーが使う範囲に入るかを答える。
 *
 * @param port ポート番号。
 */
export function isRealFactoryPort(port: number): boolean {
  return port >= REAL_FACTORY_PORTS.first && port <= REAL_FACTORY_PORTS.last;
}

/**
 * worktree の開発サーバーが使うポート。小さい順に試す。
 *
 * メインの checkout が使う {@link DEVELOPMENT_PORT} の次から、連続して並べる。
 * worktree は使い捨てで、メインの checkout の `bun dev` と並べて動かすため、空いている最初のポートを使う。
 */
export const WORKTREE_PORTS: readonly number[] = Array.from(
  { length: WORKTREE_PORT_COUNT },
  (_, index) => FIRST_WORKTREE_PORT + index,
);

/** worktree 用のポートがすべて使用中のときに投げる。 */
export class NoFreeDevPortError extends Error {
  constructor() {
    super(
      `No free port from ${FIRST_WORKTREE_PORT} to ${LAST_WORKTREE_PORT} for the development server. Stop one of the servers using them, or start with PORT=<free port>.`,
    );
    this.name = "NoFreeDevPortError";
  }
}

/**
 * worktree の開発サーバーに渡すポートを決める。
 *
 * `PORT` が指定されているときは、呼び出し側がこの関数を使わず、`PORT` を優先する。
 *
 * - メインの checkout では、何も決めない。サーバーが {@link DEVELOPMENT_PORT} を使い、使用中なら止まる
 *   - 別のポートに移らないのは、URL を変えないため。
 *     URL が変わると、ブックマークと、オリジンごとの localStorage の設定（テーマ、アクセント色）が外れる。
 *     {@link DEVELOPMENT_PORT} を開いて、worktree の画面を見間違えることも防ぐ
 * - worktree では、{@link WORKTREE_PORTS} の中で使用中でない最初のポートを選ぶ
 *
 * @param options.isWorktree git の linked worktree で動いているか。
 * @param options.busyPorts 使用中と分かっているポート。
 * @returns 子プロセスの `PORT` に渡すポート。決めないときは undefined。
 * @throws {NoFreeDevPortError} worktree で、範囲のポートがすべて使用中のとき。
 */
export function chooseDevPort(options: {
  isWorktree: boolean;
  busyPorts: ReadonlySet<number>;
}): number | undefined {
  if (!options.isWorktree) return undefined;
  const port = WORKTREE_PORTS.find(
    (candidate) => !options.busyPorts.has(candidate),
  );
  if (port === undefined) throw new NoFreeDevPortError();
  return port;
}
